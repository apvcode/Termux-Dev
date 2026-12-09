import { Fragment, ReactNode, useLayoutEffect, useRef } from 'react';
import { ChatListItem } from '../stores/chatStore';

interface AnimatedSidebarChatListProps {
  items: ChatListItem[];
  scopeKey: string;
  listLoaded: boolean;
  exitingIds: Set<string>;
  renderItem: (item: ChatListItem) => ReactNode;
}

const SPRING_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * Renders sidebar chats with Android-matching animations:
 * - Staggered fade + subtle slide for newly added or synced chats
 * - Smooth FLIP translation when pinning/unpinning or reordering
 * - Collapse handled via `.devx-chat-anim-wrap.exiting` before removal
 */
export function AnimatedSidebarChatList({
  items,
  scopeKey,
  listLoaded,
  exitingIds,
  renderItem,
}: AnimatedSidebarChatListProps) {
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedScopeRef = useRef<string | null>(null);
  const prevOrderKeyRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const orderKey = items.map((i) => i.id).join('\n');
    const nextTops = new Map<string, number>();
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (el) nextTops.set(item.id, el.offsetTop);
    }

    if (initializedScopeRef.current !== scopeKey) {
      prevTopsRef.current = nextTops;
      prevOrderKeyRef.current = orderKey;
      if (listLoaded || items.length > 0) {
        seenIdsRef.current = new Set(items.map((i) => i.id));
        initializedScopeRef.current = scopeKey;
      }
      return;
    }

    if (!listLoaded && items.length === 0) {
      prevTopsRef.current = nextTops;
      prevOrderKeyRef.current = orderKey;
      return;
    }

    if (prevOrderKeyRef.current === orderKey) {
      prevTopsRef.current = nextTops;
      return;
    }

    let addedIdx = 0;
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (!el || typeof el.animate !== 'function') {
        seenIdsRef.current.add(item.id);
        continue;
      }

      if (!seenIdsRef.current.has(item.id)) {
        seenIdsRef.current.add(item.id);
        const delay = Math.min(addedIdx * 32, 224);
        addedIdx += 1;
        try {
          el.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.97)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 320,
              delay,
              easing: SPRING_EASE,
              fill: 'backwards',
            },
          );
        } catch {}
        continue;
      }

      const prevTop = prevTopsRef.current.get(item.id);
      const nextTop = nextTops.get(item.id);
      if (prevTop !== undefined && nextTop !== undefined) {
        const dy = prevTop - nextTop;
        if (Math.abs(dy) >= 1 && Math.abs(dy) < 600) {
          try {
            el.animate(
              [
                { transform: `translate3d(0, ${dy}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' },
              ],
              {
                duration: 340,
                easing: SPRING_EASE,
              },
            );
          } catch {}
        }
      }
    }

    seenIdsRef.current = new Set(items.map((i) => i.id));
    prevTopsRef.current = nextTops;
    prevOrderKeyRef.current = orderKey;
  }, [items, listLoaded, scopeKey]);

  return (
    <Fragment>
      {items.map((item) => {
        const isExiting = exitingIds.has(item.id);
        return (
          <div
            key={item.id}
            ref={(el) => {
              if (el) rowRefs.current.set(item.id, el);
              else rowRefs.current.delete(item.id);
            }}
            className={`devx-chat-anim-wrap${isExiting ? ' exiting' : ''}`}
          >
            {renderItem(item)}
          </div>
        );
      })}
    </Fragment>
  );
}
