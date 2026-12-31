import { useState } from 'react';
import { Star } from 'lucide-react';

interface StarRatingProps {
  value: number;
  onChange: (rating: number) => void;
  size?: 'sm' | 'md';
  compact?: boolean;
}

export function StarRating({ value, onChange, size = 'sm', compact = false }: StarRatingProps) {
  const [hovered, setHovered] = useState(0);
  const display = hovered || value;
  const isLike = display >= 4;
  const iconCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-5 h-5';

  return (
    <div
      className="inline-flex items-center gap-0.5"
      onMouseLeave={() => setHovered(0)}
      role="group"
      aria-label="Rate 1 to 5 stars"
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= display;
        return (
          <button
            key={star}
            type="button"
            onMouseEnter={() => setHovered(star)}
            onClick={() => onChange(star === value ? 0 : star)}
            aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
            className="p-0.5 rounded transition-transform active:scale-90 cursor-pointer"
          >
            <Star
              className={`${iconCls} transition-colors ${
                filled
                  ? isLike
                    ? 'fill-[var(--brand)] text-[var(--brand)]'
                    : 'fill-[var(--dislike)] text-[var(--dislike)]'
                  : 'text-[var(--text-muted)]/45 hover:text-[var(--text-muted)]'
              }`}
            />
          </button>
        );
      })}
      {value > 0 && !compact && (
        <span
          className={`ml-1.5 text-[11px] font-semibold ${
            value >= 4 ? 'text-[var(--brand)]' : 'text-[var(--dislike)]'
          }`}
        >
          {value >= 4 ? 'Liked' : 'Disliked'}
        </span>
      )}
    </div>
  );
}
