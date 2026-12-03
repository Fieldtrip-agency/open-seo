import { useLayoutEffect } from "react";

/**
 * Turns on the Optic/Pine & Linen token scope (`data-finish="optic"` on <html>)
 * while mounted. Pine & Linen replaces Optic's refractive glass surfaces with
 * flat/elevated sheets, so we intentionally skip the full-document
 * MutationObserver, ResizeObserver, and `<canvas>` displacement-map filter
 * pipeline that previously ran on every DOM mutation.
 */
export function OpticFinish() {
  useLayoutEffect(() => {
    mounts += 1;
    if (mounts === 1) stopFinish = startFinish();
    return () => {
      mounts -= 1;
      if (mounts === 0) stopFinish?.();
    };
  }, []);
  return null;
}

let mounts = 0;
let stopFinish: (() => void) | null = null;

function startFinish() {
  const root = document.documentElement;
  root.dataset.finish = "optic";
  return () => {
    delete root.dataset.finish;
  };
}
