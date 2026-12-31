import { useState } from 'react';
import { ExternalLink, HelpCircle } from 'lucide-react';

interface ApiKeyHelpTooltipProps {
  provider: 'youtube' | 'ticketmaster';
}

const HELP_CONTENT: Record<
  'youtube' | 'ticketmaster',
  {
    title: string;
    quota: string;
    steps: string[];
    url: string;
    linkLabel: string;
  }
> = {
  youtube: {
    title: 'How to get a YouTube API key',
    quota: 'Free tier: 10,000 units/day',
    steps: [
      'Open Google Cloud Console and create or select a project.',
      'Enable "YouTube Data API v3" in the API Library.',
      'Go to Credentials → Create Credentials → API key.',
      'Paste the key (starts with AIza…) here.',
    ],
    url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
    linkLabel: 'Open Google Cloud Console',
  },
  ticketmaster: {
    title: 'How to get a Ticketmaster API key',
    quota: 'Free tier: 5,000 calls/day',
    steps: [
      'Sign up at the Ticketmaster Developer Portal.',
      'Open "My Apps" and view your default app (or add a new one).',
      'Copy the "Consumer Key" value.',
      'Paste it here to supplement concert scraping.',
    ],
    url: 'https://developer.ticketmaster.com/',
    linkLabel: 'Open Ticketmaster Developer Portal',
  },
};

export function ApiKeyHelpTooltip({ provider }: ApiKeyHelpTooltipProps) {
  const [open, setOpen] = useState(false);
  const content = HELP_CONTENT[provider];

  return (
    <span
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={content.title}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) {
            setOpen(false);
          }
        }}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--text-muted)] hover:text-[var(--brand)] focus:text-[var(--brand)] transition cursor-pointer"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 bottom-full mb-2 z-[95] w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-raised)] p-3.5 shadow-2xl text-left space-y-2"
        >
          <div>
            <p className="text-xs font-bold text-[var(--text)]">{content.title}</p>
            <p className="text-[10px] font-semibold text-[var(--brand)] mt-0.5">{content.quota}</p>
          </div>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-[var(--text-muted)] leading-snug">
            {content.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <a
            href={content.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--brand)] hover:underline pt-0.5"
          >
            {content.linkLabel}
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </span>
  );
}
