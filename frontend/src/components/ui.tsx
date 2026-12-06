import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import clsx from 'clsx';
import { AlertCircle, AlertTriangle, Check, X } from 'lucide-react';
import type { Team } from '../lib/api';
import { inkOn, logoOnDark } from '../lib/teams';

/** Team logo followed by the team's abbreviation on a leaning slab of its color. */
export const TeamBadge = ({ team, fallback }: { team?: Team; fallback?: string }) => {
  const style: CSSProperties = {
    backgroundColor: team?.color ? `#${team.color}` : 'var(--color-navy-deep)',
    color: inkOn(team?.color),
  };

  return (
    <span className="flex shrink-0 items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center">
        {team?.logo_url && (
          <img src={logoOnDark(team.logo_url)} alt="" className="h-8 w-8 object-contain" />
        )}
      </span>
      <span
        className="slant display min-w-[3.25rem] px-2 py-1.5 text-center text-[17px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.4)]"
        style={style}
      >
        {team?.abbreviation || fallback || '?'}
      </span>
    </span>
  );
};

export const PageHeader = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
    <h2 className="display text-4xl">{title}</h2>
    {children && <div className="flex flex-wrap items-center gap-4">{children}</div>}
  </div>
);

/** A row of leaning buttons where exactly one is picked. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-[3px] pl-1">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={clsx(
            'slant display px-4 py-2 text-[15px] transition-colors',
            value === option ? 'bg-white text-navy' : 'bg-panel text-white hover:bg-panel-hi'
          )}
        >
          <span className="unslant">{option}</span>
        </button>
      ))}
    </div>
  );
}

/** The red call-to-action. */
export const PrimaryButton = ({
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    type="button"
    {...props}
    className={clsx(
      'slant display bg-brand px-6 py-2.5 text-lg text-white transition-colors hover:bg-brand-hi disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
  >
    <span className="unslant flex items-center justify-center gap-2">{children}</span>
  </button>
);

export const Banner = ({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) => {
  const Icon = tone === 'warn' ? AlertTriangle : AlertCircle;
  return (
    <div
      className={clsx(
        'mb-6 flex items-center gap-3 border-l-4 bg-panel px-4 py-3 font-medium',
        tone === 'warn' ? 'border-warn text-warn' : 'border-white text-white'
      )}
    >
      <Icon size={20} className="shrink-0" />
      <span>{children}</span>
    </div>
  );
};

/** Small leaning label, such as "Final" on a game. */
export const Tag = ({
  tone = 'brand',
  title,
  children,
}: {
  tone?: 'brand' | 'light' | 'outline';
  title?: string;
  children: ReactNode;
}) => (
  <span
    title={title}
    className={clsx(
      'slant display px-2.5 py-1 text-[13px] tracking-wider',
      tone === 'brand' && 'bg-brand text-white',
      tone === 'light' && 'bg-white text-navy',
      tone === 'outline' && 'text-white shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.75)]'
    )}
  >
    {children}
  </span>
);

/**
 * Shown in place of a percentage once the outcome is certain: a green slab
 * for something clinched, a dark one for something that can no longer happen.
 */
export const SettledSlab = ({
  outcome,
  label,
  size = 'small',
  className,
}: {
  outcome: 'clinched' | 'out';
  label: string;
  size?: 'small' | 'large';
  className?: string;
}) => {
  const Icon = outcome === 'clinched' ? Check : X;
  return (
    <span
      className={clsx(
        'slant display inline-flex items-center justify-center tracking-wider',
        size === 'large' ? 'px-3.5 py-2 text-[19px]' : 'px-2.5 py-1 text-[13px]',
        outcome === 'clinched'
          ? 'bg-pos text-navy'
          : 'bg-navy-deep text-mut shadow-[inset_0_0_0_1px_rgba(169,185,214,0.45)]',
        className
      )}
    >
      <span className="unslant flex items-center gap-1.5">
        <Icon size={size === 'large' ? 18 : 14} strokeWidth={3.5} aria-hidden />
        {label}
      </span>
    </span>
  );
};

export const PageMessage = ({ tone = 'muted', children }: { tone?: 'muted' | 'error'; children: ReactNode }) => (
  <div className={clsx('p-8 font-medium', tone === 'error' ? 'text-neg' : 'text-mut')}>{children}</div>
);
