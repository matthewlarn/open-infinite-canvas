/** The longest, in milliseconds, a screen in iframe mode keeps showing its picture while the page inside loads. */
export const IFRAME_HOLD_MS = 4000;

/**
 * Keeps the picture of a screen in iframe mode on show until the page inside the iframe has loaded.
 *
 * A new iframe is a white page until its document has arrived and painted. Without this a screen that goes live
 * covers its picture with that white page, and the screen flashes white and then fills in, as if it were reloading.
 * While the page loads, the frame carries `data-ic-wait`, which makes the frame and its iframe see-through so the
 * picture on the far canvas shows. One frame after the `load` event, or after {@link IFRAME_HOLD_MS} if that
 * event never comes, the mark is removed and the page shows.
 *
 * Call it with the iframe once it is in its frame. Returns a function that stops the wait.
 */
export function holdUntilLoaded(iframe: HTMLIFrameElement): () => void {
  const host = iframe.parentElement;
  if (!host) return () => {};
  host.setAttribute("data-ic-wait", "");
  let raf = 0;
  const release = () => {
    clearTimeout(timer);
    iframe.removeEventListener("load", onLoad);
    cancelAnimationFrame(raf);
    host.removeAttribute("data-ic-wait");
  };
  /* One frame later, so the page's first paint is in before the picture goes. */
  const onLoad = () => {
    raf = requestAnimationFrame(() => (raf = requestAnimationFrame(release)));
  };
  const timer = window.setTimeout(release, IFRAME_HOLD_MS);
  iframe.addEventListener("load", onLoad);
  return release;
}
