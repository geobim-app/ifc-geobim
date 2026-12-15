/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useId } from 'react';
import { cn } from '@/lib/utils';

/** The product name: one spelling in every locale (brand rule), so not a catalogue string. */
export const PRODUCT_NAME = 'ifc.geoBIM.app';

/**
 * The geoBIM.app mark (same drawing as `brand/geobim/mark-favicon.svg`): a
 * globe with three building bars. Its own colours in both themes, as a logo.
 * Decorative: the name beside it, or the control it sits in, carries the meaning.
 */
export function BrandMark({ className }: { className?: string }) {
  const id = useId();
  const grad = `${id}-g`;
  const clip = `${id}-c`;
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={cn('shrink-0', className)}>
      <defs>
        <linearGradient id={grad} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#6EECD8" />
          <stop offset="100%" stopColor="#3DB8A0" />
        </linearGradient>
        <clipPath id={clip}><circle cx="16" cy="16" r="14" /></clipPath>
      </defs>
      <circle cx="16" cy="16" r="14" fill="#0E1117" stroke={`url(#${grad})`} strokeWidth="1.5" />
      <g clipPath={`url(#${clip})`} opacity="0.2" fill="none" stroke="#6EECD8" strokeWidth="0.5">
        <ellipse cx="16" cy="16" rx="14" ry="5" />
        <ellipse cx="16" cy="16" rx="14" ry="10" />
        <ellipse cx="16" cy="16" rx="5" ry="14" />
        <ellipse cx="16" cy="16" rx="10" ry="14" />
      </g>
      <g clipPath={`url(#${clip})`} fill="#6EECD8" data-mark-accent="">
        <rect x="9" y="12" width="3.5" height="11" opacity="0.6" rx="0.5" />
        <rect x="13.5" y="8" width="3.5" height="15" opacity="0.9" rx="0.5" />
        <rect x="18" y="11" width="3.5" height="12" opacity="0.5" rx="0.5" />
      </g>
    </svg>
  );
}

/** The mark plus the name in the brand's wide lettering. Never uppercased. */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex select-none items-center gap-1.5 text-sm leading-none text-foreground font-wide', className)}>
      <BrandMark className="h-6 w-auto" />
      {PRODUCT_NAME}
    </span>
  );
}
