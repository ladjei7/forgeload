// The page scrolls inside #app-scroll (see app/layout.tsx), not the document. iOS 26 leaves fixed bars
// (tab bar, rest timer) stuck mid-screen after the keyboard closes when the document itself scrolls.
export function scroller(): HTMLElement {
  return document.getElementById('app-scroll') ?? (document.scrollingElement as HTMLElement) ?? document.documentElement;
}
