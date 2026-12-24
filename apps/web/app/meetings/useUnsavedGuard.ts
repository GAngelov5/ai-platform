"use client";

import { useEffect, useRef } from "react";

/** A link that leaves this page inside the app (not a new tab, a download, another site, or a jump within the page). */
function leavesPage(a: HTMLAnchorElement) {
  if (a.target && a.target !== "_self") return false;
  if (a.hasAttribute("download")) return false;
  const to = new URL(a.href, window.location.href);
  if (to.origin !== window.location.origin) return false;
  return to.pathname !== window.location.pathname || to.search !== window.location.search;
}

/**
 * Asks before unsaved changes are lost: closing or reloading the tab (`beforeunload`), following an
 * in-app link (the header's too), and the browser's Back button. The App Router has no way to block
 * a navigation, so Back is caught with an extra history entry of this same page: going back lands
 * on it, and if the person stays the entry is put back.
 */
export function useUnsavedGuard(dirty: boolean, message: string) {
  const text = useRef(message);
  // The extra history entry is added once per visit, even if the changes are undone and made again.
  const sentinel = useRef(false);
  useEffect(() => {
    text.current = message;
  }, [message]);

  useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers show the prompt only when returnValue is set.
      e.returnValue = "";
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const path = e.composedPath();
      const link = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].find((a) => path.includes(a));
      if (link === undefined || !leavesPage(link)) return;
      if (window.confirm(text.current)) return;
      e.preventDefault();
      e.stopPropagation();
    };

    let leaving = false;
    if (!sentinel.current) {
      sentinel.current = true;
      window.history.pushState(window.history.state, "", window.location.href);
    }
    const onPopState = () => {
      if (leaving) return;
      if (window.confirm(text.current)) {
        leaving = true;
        window.history.back();
      } else {
        window.history.pushState(window.history.state, "", window.location.href);
      }
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, [dirty]);
}
