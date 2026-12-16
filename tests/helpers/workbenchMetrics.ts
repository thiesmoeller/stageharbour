import type { Page } from '@playwright/test';

export async function measureWorkbench(page: Page) {
  return page.evaluate(() => {
    type Rect = { left: number; top: number; right: number; bottom: number };
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const client = { left: 0, top: 0, right: width, bottom: height };
    function intersect(a: Rect, b: Rect): Rect {
      return { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
        right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
    }
    function visibleRects(selector: string) {
      return Array.from(document.querySelectorAll(selector)).flatMap(element => {
        if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return [];
        let rect = intersect(element.getBoundingClientRect(), client);
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(parent);
          const bounds = parent.getBoundingClientRect();
          rect = intersect(rect, {
            left: overflowX === 'visible' ? 0 : bounds.left,
            right: overflowX === 'visible' ? width : bounds.right,
            top: overflowY === 'visible' ? 0 : bounds.top,
            bottom: overflowY === 'visible' ? height : bounds.bottom,
          });
        }
        return rect.right > rect.left && rect.bottom > rect.top ? [rect] : [];
      });
    }
    const surfaces = visibleRects('[data-testid="plan-canvas"], .venue-plan > svg, [data-renderer="stage"] canvas, .designer-model .designer-canvas canvas');
    const overlays = visibleRects('.plan-viewbar h3, .plan-zoom, .stage-toolbar, .editor-dock, .plan-status, .tool-rail, .panel-rail, .designer-left, .designer-right, .model-tool-rail, .designer-model-footer');
    // Partition rectangles at their edges to count overlapping surfaces and occlusion once.
    const all = [...surfaces, ...overlays];
    const xs = [...new Set(all.flatMap(rect => [rect.left, rect.right]))].sort((a, b) => a - b);
    const ys = [...new Set(all.flatMap(rect => [rect.top, rect.bottom]))].sort((a, b) => a - b);
    const covers = (rect: Rect, x: number, y: number) => rect.left <= x && x < rect.right && rect.top <= y && y < rect.bottom;
    let drawablePx = 0;
    for (const [i, x] of xs.slice(0, -1).entries()) {
      for (const [j, y] of ys.slice(0, -1).entries()) {
        if (surfaces.some(rect => covers(rect, x, y)) && !overlays.some(rect => covers(rect, x, y))) {
          drawablePx += (xs[i + 1]! - x) * (ys[j + 1]! - y);
        }
      }
    }
    const chromePx = visibleRects('.masthead, .compact-editor-heading, .workspace-statusbar, .designer-commandbar')
      .reduce((sum, rect) => sum + rect.bottom - rect.top, 0);
    return {
      width, height, drawablePx: Math.round(drawablePx), share: drawablePx / (width * height), chromePx,
      panes: surfaces.map(rect => ({ width: rect.right - rect.left, height: rect.bottom - rect.top })),
      rootScroll: { x: document.documentElement.scrollWidth - width, y: document.documentElement.scrollHeight - height },
    };
  });
}
