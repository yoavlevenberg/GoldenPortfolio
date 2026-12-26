/** Shared building blocks. Screens use these instead of styling their own. */
import { useEffect, useId, useRef } from 'react';
import clsx from 'clsx';
import { Loader2, X } from 'lucide-react';
import { SCORE_BANDS, bandFor } from '@/utils/analysis/recommendationEngine';
import { pct, usd } from '@/utils/format';

export const TONE_TEXT = { good: 'text-up', neutral: 'text-ink', caution: 'text-brass', weak: 'text-down' };
const TONE_BAR = { good: '#1FA99A', neutral: '#7E9A8F', caution: '#BF9730', weak: '#E06038' };

export function Button({ kind = 'plain', className, busy, children, ...rest }) {
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        kind === 'primary' && 'bg-brass text-felt hover:bg-[#EBCD7B]',
        kind === 'plain' && 'border border-line text-ink hover:bg-raised',
        kind === 'quiet' && 'px-2 text-ink2 hover:text-ink',
        kind === 'danger' && 'border border-down/50 text-down hover:bg-down/10',
        className,
      )}
      {...rest}
      disabled={busy || rest.disabled}
    >
      {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className, ...rest }) {
  return (
    <button type="button" aria-label={label} title={label}
      className={clsx('inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink2 hover:bg-raised hover:text-ink disabled:opacity-40', className)} {...rest}>
      {children}
    </button>
  );
}

export function Section({ title, note, action, children, className, id }) {
  return (
    <section id={id} className={clsx('mt-10', className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <h2>{title}</h2>
          {note && <p className="mt-0.5 max-w-prose text-sm text-ink2">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export const Panel = ({ className, ...rest }) => <div className={clsx('rounded-xl bg-panel p-4 sm:p-5', className)} {...rest} />;

export function Change({ value, money, className }) {
  if (value === null || value === undefined) return <span className="text-ink2">—</span>;
  const tone = value > 0 ? 'text-up' : value < 0 ? 'text-down' : 'text-ink2';
  return <span className={clsx('nums whitespace-nowrap', tone, className)}>{money ? usd(value, { signed: true }) : pct(value, { signed: true })}</span>;
}

export function Stat({ label, value, sub }) {
  return (
    <div>
      <dt className="text-sm text-ink2">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">{value}</dd>
      {sub && <dd className="text-sm text-ink2">{sub}</dd>}
    </div>
  );
}

export function Segmented({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md bg-felt p-0.5">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={clsx('min-h-9 rounded px-3 text-sm', value === key ? 'bg-raised text-ink' : 'text-ink2 hover:text-ink')}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** The app's one recurring picture: a 0–100 ruler, marked at the band limits, read left to right. */
export function ScoreRuler({ score, size = 'md', label }) {
  const band = bandFor(score);
  const known = typeof score === 'number';
  return (
    <div dir="ltr" role="img" aria-label={`${label ?? 'ציון'}: ${known ? `${Math.round(score)} מתוך 100` : 'אין נתון'}`} className="relative w-full pt-1">
      <div className={clsx('relative w-full overflow-hidden rounded-full bg-felt', size === 'lg' ? 'h-3' : 'h-1.5')}>
        {known && <div className="h-full rounded-full" style={{ width: `${score}%`, background: TONE_BAR[band.tone] }} />}
        {SCORE_BANDS.filter((b) => b.min > 0).map((b) => (
          <span key={b.key} className="absolute top-0 h-full w-0.5 bg-panel" style={{ left: `${b.min}%` }} />
        ))}
      </div>
      {size === 'lg' && (
        <div className="relative mt-1 h-4 text-xs text-ink2">
          {[0, ...SCORE_BANDS.map((b) => b.min).filter(Boolean), 100].map((v) => (
            <span key={v} className="nums absolute" style={{ left: `${v}%`, transform: `translateX(${v === 0 ? 0 : v === 100 ? -100 : -50}%)` }}>{v}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose}
      onMouseDown={(e) => e.target === ref.current && ref.current.close()}
      className={clsx('m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-line bg-panel p-0 text-ink', wide ? 'max-w-2xl' : 'max-w-md')}>
      <div className="p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={id}>{title}</h2>
          <IconButton label="סגירה" className="-mt-2 -me-2" onClick={() => ref.current.close()}><X size={18} /></IconButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Field({ label, hint, error, children }) {
  const id = useId();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm text-ink2">{label}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': error || hint ? `${id}-d` : undefined })}
      {(error || hint) && <p id={`${id}-d`} className={clsx('mt-1 text-sm', error ? 'text-down' : 'text-ink2')}>{error || hint}</p>}
    </div>
  );
}

export const Loading = ({ text = 'טוען…' }) => (
  <div role="status" className="flex items-center gap-2 py-16 text-ink2"><Loader2 size={18} className="animate-spin" aria-hidden />{text}</div>
);

export function Empty({ title, children, action }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-5 py-10">
      <p className="font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-prose text-ink2">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const Problem = ({ error, onRetry }) => (
  <div role="alert" className="rounded-xl bg-panel p-5">
    <p className="font-semibold">לא הצלחנו להציג את המסך הזה</p>
    <p className="mt-1 text-ink2">{error?.message}</p>
    {onRetry && <Button className="mt-4" onClick={onRetry}>ניסיון נוסף</Button>}
  </div>
);
