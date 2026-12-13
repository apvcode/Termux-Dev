/** Subtle shimmer placeholder shown while a chat or agent session loads. */
export function FeedSkeleton({ label }: { label: string }) {
  return (
    <div className="devx-feed-skeleton" role="status" aria-label={label}>
      <div className="devx-skel-user-row">
        <div className="devx-skel-pill devx-skel-shimmer" />
      </div>
      <div className="devx-skel-assistant-block">
        <div className="devx-skel-chip devx-skel-shimmer" />
        <div className="devx-skel-line w-85 devx-skel-shimmer" />
        <div className="devx-skel-line w-70 devx-skel-shimmer" />
        <div className="devx-skel-line w-45 devx-skel-shimmer" />
      </div>
      <div className="devx-skel-user-row">
        <div className="devx-skel-pill short devx-skel-shimmer" />
      </div>
      <div className="devx-skel-assistant-block">
        <div className="devx-skel-line w-75 devx-skel-shimmer" />
        <div className="devx-skel-line w-60 devx-skel-shimmer" />
      </div>
    </div>
  );
}
