// Keep the current section visible on deep links and rotation without scrolling the page.
export function revealCurrentLink(link: HTMLAnchorElement | null) {
  const bar = link?.parentElement;
  if (!bar || !link) return;
  const observer = new ResizeObserver(() => {
    if (bar.scrollWidth <= bar.clientWidth) return;
    const rect = link.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) {
      bar.scrollLeft += rect.left - bounds.left + (rect.width - bounds.width) / 2;
    }
  });
  observer.observe(bar);
  observer.observe(link);
  return () => observer.disconnect();
}
