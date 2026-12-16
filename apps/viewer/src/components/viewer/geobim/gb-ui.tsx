/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The look of the geoBIM.app dialogs on ifc.geobim.app, the same as the
 * geoBIM plugins for Revit and Rhino (geobim-rhino UI/Theme.cs, colours from
 * GeoBim.Core/UiPalette.cs): a header with icon and title, white cards on a
 * grey surface, fields with the label above and the hint below, choices as
 * cards, callouts, and a footer bar with the main button on the right.
 */

import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import geobimIcon from './icons/geobim.svg';
import ionIcon from './icons/ion.svg';
import originIcon from './icons/origin.svg';

export const GB_ICONS = { geobim: geobimIcon, ion: ionIcon, origin: originIcon } as const;
export type GbIconName = keyof typeof GB_ICONS;

export function GbHeader({ icon, title, subtitle }: { icon: GbIconName; title: string; subtitle?: ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 px-6 pt-5 pb-2">
      <img src={GB_ICONS[icon]} alt="" width={32} height={32} className="mt-0.5 h-8 w-8 shrink-0" />
      <div className="min-w-0">
        <div className="text-[20px] font-semibold leading-tight text-[#1D2329] dark:text-[#E7EAED]">{title}</div>
        {subtitle && <div className="mt-0.5 truncate text-[13px] text-[#5D6873] dark:text-[#9BA6B1]">{subtitle}</div>}
      </div>
    </div>
  );
}

/** Body of a geoBIM dialog: the grey surface the cards sit on, scrolling when tall. */
export function GbBody({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2.5 pb-1">{children}</div>;
}

export function GbFooter({ left, children }: { left?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 border-t border-[#DDE2E7] bg-[#EBEEF1] px-6 py-3.5 dark:border-[#3A4149] dark:bg-[#191C20]">
      <div className="min-w-0 flex-1 text-xs text-[#5D6873] dark:text-[#9BA6B1]">{left}</div>
      {children}
    </div>
  );
}

export function GbCard({ title, aside, children, className }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mb-3 rounded-lg border border-[#DDE2E7] bg-white px-4 py-3.5 dark:border-[#3A4149] dark:bg-[#282D33]', className)}>
      {(title || aside) && (
        <div className="mb-2 flex items-center gap-2">
          {title && <h3 className="flex-1 text-[14px] font-semibold text-[#1D2329] dark:text-[#E7EAED]">{title}</h3>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function GbField({ label, htmlFor, hint, children, className }: {
  label?: string; htmlFor?: string; hint?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <div className={cn('mb-3 last:mb-0', className)}>
      {label && <label htmlFor={htmlFor} className="mb-1.5 block text-[12px] font-medium text-[#1D2329] dark:text-[#E7EAED]">{label}</label>}
      {children}
      {hint && <div className="mt-1.5 text-[12px] leading-snug text-[#5D6873] dark:text-[#9BA6B1]">{hint}</div>}
    </div>
  );
}

export function GbHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[12px] leading-snug text-[#5D6873] dark:text-[#9BA6B1]', className)}>{children}</p>;
}

/** A choice drawn as a card (the target of an upload). */
export function GbChoice({ selected, icon, title, text, onSelect, disabled }: {
  selected: boolean; icon: GbIconName; title: string; text: string; onSelect: () => void; disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex min-w-0 flex-1 items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
        selected
          ? 'border-[#1B7E6D] bg-[#E3F3EF] ring-1 ring-[#1B7E6D] dark:border-[#2ECFB0] dark:bg-[#1C3B36] dark:ring-[#2ECFB0]'
          : 'border-[#C3CBD3] bg-white hover:bg-[#F1F4F6] dark:border-[#4A525C] dark:bg-[#22262B] dark:hover:bg-[#3A414A]',
      )}
    >
      <img src={GB_ICONS[icon]} alt="" width={28} height={28} className="h-7 w-7 shrink-0" />
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-[#1D2329] dark:text-[#E7EAED]">{title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-[#5D6873] dark:text-[#9BA6B1]">{text}</span>
      </span>
    </button>
  );
}

export type GbKind = 'info' | 'ok' | 'warn' | 'error';

const CALLOUT: Record<GbKind, { cls: string; Icon: typeof Info }> = {
  info: { cls: 'bg-[#E9F1FB] text-[#1C4E89] dark:bg-[#1B2A3B] dark:text-[#9CC7FF]', Icon: Info },
  ok: { cls: 'bg-[#E4F4EC] text-[#17663A] dark:bg-[#163126] dark:text-[#8BDDA8]', Icon: CheckCircle2 },
  warn: { cls: 'bg-[#FFF3E0] text-[#8A4600] dark:bg-[#3A2B14] dark:text-[#FFC680]', Icon: AlertTriangle },
  error: { cls: 'bg-[#FCEAEA] text-[#A1262B] dark:bg-[#3C1F22] dark:text-[#FFA3A6]', Icon: XCircle },
};

export function GbCallout({ kind, children, className }: { kind: GbKind; children: ReactNode; className?: string }) {
  const { cls, Icon } = CALLOUT[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cn('mb-3 flex items-start gap-2 rounded-md px-3 py-2 text-[12.5px] leading-snug', cls, className)}>
      <Icon className="mt-[1px] h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A status dot, as in the plugins' settings. */
export function GbDot({ kind }: { kind: 'ok' | 'warn' | 'error' }) {
  const color = kind === 'ok' ? 'bg-[#2E9E5B] dark:bg-[#8BDDA8]' : kind === 'warn' ? 'bg-[#E08A00] dark:bg-[#FFC680]' : 'bg-[#D13438] dark:bg-[#FFA3A6]';
  return <span aria-hidden className={cn('inline-block h-2 w-2 shrink-0 rounded-full', color)} />;
}

export function GbButton({ variant = 'secondary', className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'link' }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'h-8 rounded-md bg-[#1B7E6D] px-4 text-white hover:bg-[#166A5C] active:bg-[#11554A] dark:bg-[#2ECFB0] dark:text-[#0C2621] dark:hover:bg-[#55DCC2]',
        variant === 'secondary' && 'h-8 rounded-md border border-[#C3CBD3] bg-white px-3 text-[#1D2329] hover:bg-[#F1F4F6] active:bg-[#E4E9ED] dark:border-[#4A525C] dark:bg-[#323840] dark:text-[#E7EAED] dark:hover:bg-[#3A414A]',
        variant === 'link' && 'h-auto p-0 text-[#1B7E6D] hover:underline dark:text-[#2ECFB0]',
        className,
      )}
    />
  );
}

/** Text input in the plugins' style (the viewer's Input is denser). */
export function GbInput({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'h-8 w-full min-w-0 rounded-md border border-[#C3CBD3] bg-white px-2.5 text-[13px] text-[#1D2329] outline-none placeholder:text-[#8A949E] focus:border-[#1B7E6D] focus:ring-1 focus:ring-[#1B7E6D] disabled:opacity-60 dark:border-[#4A525C] dark:bg-[#22262B] dark:text-[#E7EAED] dark:focus:border-[#2ECFB0] dark:focus:ring-[#2ECFB0]',
        className,
      )}
    />
  );
}

export function GbSelect({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'h-8 w-full min-w-0 rounded-md border border-[#C3CBD3] bg-white px-2 text-[13px] text-[#1D2329] outline-none focus:border-[#1B7E6D] focus:ring-1 focus:ring-[#1B7E6D] disabled:opacity-60 dark:border-[#4A525C] dark:bg-[#22262B] dark:text-[#E7EAED]',
        className,
      )}
    >
      {children}
    </select>
  );
}

export function GbCheck({ id, checked, onChange, disabled, children }: {
  id: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2 text-[12.5px] text-[#1D2329] dark:text-[#E7EAED]">
      <input id={id} type="checkbox" className="mt-[2px] h-3.5 w-3.5 accent-[#1B7E6D]" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function GbRadio({ name, checked, onChange, disabled, children }: {
  name: string; checked: boolean; onChange: () => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-[13px] text-[#1D2329] dark:text-[#E7EAED]">
      <input type="radio" name={name} className="mt-[3px] h-3.5 w-3.5 accent-[#1B7E6D]" checked={checked} disabled={disabled} onChange={onChange} />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}
