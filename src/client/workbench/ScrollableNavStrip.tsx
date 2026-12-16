import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import { revealCurrentLink } from './revealCurrentLink.js';

export interface NavStripItem {
  key: string;
  href: string;
  label: string;
  current?: boolean;
  rel?: string;
}

interface ScrollableNavStripProps {
  items: readonly NavStripItem[];
  navClassName: string;
  ariaLabel: string;
  moreLabel: string;
}

export function ScrollableNavStrip({ items, navClassName, ariaLabel, moreLabel }: ScrollableNavStripProps) {
  const navRef = useRef<HTMLElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `nav-overflow-${rawId}`;
  const anchorName = `--nav-more-${rawId}`;

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const updateOverflow = () => {
      setOverflowing(nav.scrollWidth > nav.clientWidth + 1);
    };

    updateOverflow();
    const resizeObserver = new ResizeObserver(updateOverflow);
    resizeObserver.observe(nav);
    for (const child of nav.children) {
      resizeObserver.observe(child);
    }

    let edgeObserver: IntersectionObserver | undefined;
    const supportsScrollTimeline = typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline', 'scroll()');
    if (!supportsScrollTimeline) {
      const first = nav.firstElementChild;
      const last = nav.lastElementChild;
      if (first && last && first !== last) {
        edgeObserver = new IntersectionObserver(
          entries => {
            for (const { target, intersectionRatio } of entries) {
              nav.classList.toggle(target === first ? 'more-start' : 'more-end', intersectionRatio < 1);
            }
          },
          { root: nav, threshold: 1, rootMargin: '1px' },
        );
        edgeObserver.observe(first);
        edgeObserver.observe(last);
      }
    }

    return () => {
      resizeObserver.disconnect();
      edgeObserver?.disconnect();
      nav.classList.remove('more-start', 'more-end');
    };
  }, [items]);

  const closePopover = () => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      popover?.hidePopover?.();
    } catch {
      // Ignore if popover is already closed or unsupported.
    }
  };

  return (
    <div className="nav-strip" data-overflow={overflowing ? 'true' : undefined}>
      <nav ref={navRef} className={`${navClassName} nav-strip-scroller`} aria-label={ariaLabel}>
        {items.map(item => (
          <a
            key={item.key}
            ref={item.current ? revealCurrentLink : undefined}
            href={item.href}
            rel={item.rel}
            aria-current={item.current ? 'page' : undefined}
          >
            {item.label}
          </a>
        ))}
      </nav>
      {overflowing && (
        <>
          <button
            type="button"
            className="nav-strip-more quiet"
            style={{ anchorName } as CSSProperties}
            {...({ popoverTarget: popoverId, popoverTargetAction: 'toggle' } as Record<string, string>)}
            aria-controls={popoverId}
            aria-label={moreLabel}
            title={moreLabel}
          >
            <span aria-hidden="true">⋯</span>
          </button>
          <div
            ref={popoverRef}
            id={popoverId}
            className="nav-strip-popover"
            style={{ positionAnchor: anchorName } as CSSProperties}
            {...({ popover: 'auto' } as Record<string, string>)}
          >
            <p className="nav-strip-popover-title">{ariaLabel}</p>
            <ul className="nav-strip-popover-list">
              {items.map(item => (
                <li key={item.key}>
                  <a
                    href={item.href}
                    rel={item.rel}
                    aria-current={item.current ? 'page' : undefined}
                    onClick={closePopover}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
