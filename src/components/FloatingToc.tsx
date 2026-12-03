import { useEffect, useState } from 'react';
import { m } from 'motion/react';
import { t, type Lang } from '../i18n';

type HeadingLevel = 1 | 2 | 3;

interface TocItem {
  id: string;
  text: string;
  level: HeadingLevel;
}

interface FloatingTocProps {
  lang: Lang;
  /** Element that contains the page headings. */
  contentSelector?: string;
}

const BAR_WIDTH: Record<HeadingLevel, number> = { 1: 30, 2: 22, 3: 14 };

const ITEM_INDENT: Record<HeadingLevel, string> = {
  1: 'pl-2',
  2: 'pl-4',
  3: 'pl-6',
};

const ITEM_SIZE: Record<HeadingLevel, string> = {
  1: 'text-[0.72rem]',
  2: 'text-[0.7rem]',
  3: 'text-[0.68rem]',
};

function slugify(text: string) {
  return (
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export default function FloatingToc({ lang, contentSelector = '#main' }: FloatingTocProps) {
  const label = t(lang).ui.onThisPage;
  const [items, setItems] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const content = document.querySelector(contentSelector);
    if (!content) return;

    let currentHeadings: HTMLElement[] = [];
    let teardown: (() => void) | null = null;
    let frame: number | null = null;
    let deepLinked = false;

    const scan = () => {
      const headings = Array.from(content.querySelectorAll<HTMLElement>('h1, h2, h3')).filter(
        (heading) => !heading.closest('[data-floating-toc]'),
      );

      /* The router can mount the next page after this effect runs, so the
         observer below rescans. Skip when the same headings are still mounted
         to avoid resetting state on unrelated DOM updates. */
      const unchanged =
        headings.length === currentHeadings.length &&
        headings.every((heading, index) => heading === currentHeadings[index]);
      if (unchanged) return;

      teardown?.();
      teardown = null;
      currentHeadings = headings;

      if (headings.length === 0) {
        setItems([]);
        setActiveId(null);
        return;
      }

      const usedIds = new Set(headings.map((heading) => heading.id).filter(Boolean));
      const nextItems: TocItem[] = headings.map((heading) => {
        /* Decorative prefixes (e.g. the "##" span in <Heading>) are aria-hidden. */
        const clone = heading.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove());
        const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim() || 'Section';

        if (!heading.id) {
          const base = slugify(text);
          let id = base;
          let suffix = 2;
          while (usedIds.has(id) || document.getElementById(id)) id = `${base}-${suffix++}`;
          heading.id = id;
        }

        usedIds.add(heading.id);

        return {
          id: heading.id,
          text,
          level: Number(heading.tagName[1]) as HeadingLevel,
        };
      });

      setItems(nextItems);
      setActiveId((current) =>
        current && nextItems.some((item) => item.id === current) ? current : nextItems[0].id,
      );

      /* The lowest heading inside the top quarter of the viewport is the one
         currently being read. Keeping the map lets the active line stay put
         when no heading is in that strip (e.g. the end of the article). */
      const visible = new Map<string, number>();
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              visible.set(entry.target.id, entry.boundingClientRect.top);
            } else {
              visible.delete(entry.target.id);
            }
          }

          if (visible.size === 0) return;

          let nextActive: string | null = null;
          let lowestTop = -Infinity;
          for (const [id, top] of visible) {
            if (top > lowestTop) {
              lowestTop = top;
              nextActive = id;
            }
          }

          if (nextActive) setActiveId(nextActive);
        },
        { rootMargin: '0px 0px -75% 0px', threshold: 0 },
      );

      headings.forEach((heading) => observer.observe(heading));

      /* Hovering a heading highlights its line, and hovering a line highlights
         the heading. The reverse direction is wired directly on the headings
         because they live outside this component's React tree. */
      const headingHoverHandlers = headings.map((heading) => {
        heading.setAttribute('data-toc-heading', '');

        const enter = () => setHoveredId(heading.id);
        const leave = () =>
          setHoveredId((current) => (current === heading.id ? null : current));

        heading.addEventListener('mouseenter', enter);
        heading.addEventListener('mouseleave', leave);

        return { heading, enter, leave };
      });

      teardown = () => {
        observer.disconnect();
        for (const { heading, enter, leave } of headingHoverHandlers) {
          heading.removeAttribute('data-toc-heading');
          heading.removeAttribute('data-toc-hover');
          heading.removeEventListener('mouseenter', enter);
          heading.removeEventListener('mouseleave', leave);
        }
      };

      /* Ids are assigned on the client, so honour a deep link once they exist. */
      if (!deepLinked) {
        deepLinked = true;
        const hash = decodeURIComponent(window.location.hash.slice(1));
        const hashTarget = hash ? document.getElementById(hash) : null;
        if (hashTarget) {
          window.requestAnimationFrame(() => hashTarget.scrollIntoView({ block: 'start' }));
        }
      }
    };

    /* Wait one frame so a route swap can land before the first scan. */
    frame = window.requestAnimationFrame(() => {
      frame = null;
      scan();
    });

    /* Page content can be swapped after navigation; rescan when it changes. */
    const mutations = new MutationObserver(() => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        scan();
      });
    });
    mutations.observe(content, { childList: true, subtree: true });

    return () => {
      mutations.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      teardown?.();
    };
  }, [contentSelector]);

  /* Reflect the hovered line on its heading (and vice versa). */
  useEffect(() => {
    if (!hoveredId) return;

    const heading = document.getElementById(hoveredId);
    if (!heading) return;

    heading.setAttribute('data-toc-hover', '');
    return () => heading.removeAttribute('data-toc-hover');
  }, [hoveredId]);

  const scrollTo = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    window.history.replaceState(window.history.state, '', `#${id}`);
    setActiveId(id);
  };

  if (items.length === 0) return null;

  return (
    <m.nav
      aria-label={label}
      data-floating-toc
      className="fixed right-4 top-1/2 z-40 hidden -translate-y-1/2 lg:block print:hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        setOpen(false);
        setHoveredId(null);
      }}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        setOpen(false);
        setHoveredId(null);
      }}
    >
      <div className="toc-scroll flex max-h-[calc(100vh-8rem)] flex-col items-end gap-[5px] overflow-y-auto p-2">
        {items.map((item) => {
          const isActive = activeId === item.id;
          const isHighlighted = isActive || hoveredId === item.id;

          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.text}
              aria-current={isActive ? 'location' : undefined}
              aria-controls="floating-toc-card"
              aria-expanded={open}
              onMouseEnter={() => setHoveredId(item.id)}
              onClick={() => scrollTo(item.id)}
              className="flex h-2 w-12 items-center justify-end rounded-sm"
            >
              <span
                className={`block h-[2px] rounded-full transition-all duration-200 ease-out motion-reduce:transition-none ${
                  isHighlighted ? 'bg-accent opacity-100' : 'bg-dim opacity-70'
                }`}
                style={{
                  width: BAR_WIDTH[item.level] + (isHighlighted ? 6 : 0),
                  boxShadow: isHighlighted ? '0 0 7px rgba(137, 164, 255, 0.5)' : undefined,
                }}
              />
            </button>
          );
        })}
      </div>

      <div
        id="floating-toc-card"
        aria-hidden={!open}
        inert={!open}
        className={`absolute right-full top-1/2 w-[17rem] -translate-y-1/2 pr-2 transition-[opacity,transform] duration-200 motion-reduce:transition-none ${
          open
            ? 'pointer-events-auto translate-x-0 opacity-100'
            : 'pointer-events-none translate-x-1 opacity-0'
        }`}
      >
        <div className="toc-scroll max-h-[min(70vh,24rem)] overflow-y-auto overscroll-contain rounded-lg border border-line bg-card p-2 shadow-2xl">
          <p className="px-2 pb-1.5 pt-0.5 font-mono text-[0.6rem] uppercase tracking-[0.18em] text-dim">
            {label}
          </p>
          <ul className="space-y-0.5">
            {items.map((item) => {
              const isHighlighted = activeId === item.id || hoveredId === item.id;

              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-current={activeId === item.id ? 'location' : undefined}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      scrollTo(item.id);
                    }}
                    className={`block rounded-[3px] py-1 pr-2 font-mono leading-snug transition-colors ${ITEM_INDENT[item.level]} ${ITEM_SIZE[item.level]} ${
                      isHighlighted
                        ? 'bg-raised text-accent'
                        : 'text-muted hover:bg-raised hover:text-ink'
                    }`}
                  >
                    {item.text}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </m.nav>
  );
}
