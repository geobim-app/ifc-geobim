/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Floating panel shown while a review link is open (`?share=<token>`):
 * link name, "Add comment" (asks the customer's name once), the list of
 * comments (click to fly there) and — for the signed-in owner — done/open.
 * Renders nothing outside a review link.
 */

import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Loader2, MapPin, MessageSquarePlus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useViewerStore } from '@/store';
import { useShareStore } from '@/lib/share/share-store';
import { setCommentStatus, zoomToComment } from '@/lib/share/share-session';

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

export function ShareReviewPanel() {
  const token = useShareStore((s) => s.token);
  const phase = useShareStore((s) => s.phase);
  const label = useShareStore((s) => s.label);
  const role = useShareStore((s) => s.role);
  const error = useShareStore((s) => s.error);
  const writeError = useShareStore((s) => s.writeError);
  const meta = useShareStore((s) => s.meta);
  const authorName = useShareStore((s) => s.authorName);
  const setAuthorName = useShareStore((s) => s.setAuthorName);
  const namePromptOpen = useShareStore((s) => s.namePromptOpen);
  const setNamePromptOpen = useShareStore((s) => s.setNamePromptOpen);

  const annotations = useViewerStore((s) => s.annotations);
  const activeTool = useViewerStore((s) => s.activeTool);
  const setActiveTool = useViewerStore((s) => s.setActiveTool);

  const [collapsed, setCollapsed] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const comments = useMemo(
    () => Array.from(annotations.values()).sort((a, b) => a.createdAt - b.createdAt),
    [annotations],
  );
  const openCount = comments.filter((c) => meta.get(c.id)?.status !== 'done').length;

  if (!token) return null;

  const startCommenting = () => {
    if (role === 'guest' && !authorName) {
      setNameDraft('');
      setNamePromptOpen(true);
      return;
    }
    setActiveTool(activeTool === 'annotate' ? 'select' : 'annotate');
  };

  const confirmName = () => {
    if (!nameDraft.trim()) return;
    setAuthorName(nameDraft);
    setNamePromptOpen(false);
    setActiveTool('annotate');
  };

  const busy = phase === 'opening' || phase === 'loading-models';
  const dead = phase === 'gone' || phase === 'error';

  return (
    <div
      className={cn(
        'fixed right-3 bottom-10 z-[70] w-[320px] max-w-[calc(100vw-24px)]',
        'rounded-md border border-amber-300/60 dark:border-amber-700/40',
        'bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md shadow-[0_8px_32px_rgba(0,0,0,0.18)]',
        'text-xs',
      )}
      role="region"
      aria-label="Review"
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-amber-50/40 dark:bg-amber-950/20">
        <MapPin className="h-3.5 w-3.5 text-amber-600 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-medium truncate">{label || 'Model review'}</div>
          <div className="text-[10px] text-muted-foreground">
            {busy ? 'Loading model…' : dead ? 'Unavailable'
              : `${comments.length} comment${comments.length === 1 ? '' : 's'} · ${openCount} open${role === 'owner' ? ' · owner' : ''}`}
          </div>
        </div>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setCollapsed((c) => !c)} title={collapsed ? 'Expand' : 'Collapse'}>
          {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </Button>
      </div>

      {!collapsed && (
        <div className="p-3 space-y-2">
          {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
          {writeError && (
            <div className="flex items-start gap-2 text-red-600 dark:text-red-400">
              <span className="flex-1">{writeError}</span>
              <button type="button" onClick={() => useShareStore.setState({ writeError: null })} aria-label="Dismiss">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {!dead && (
            namePromptOpen ? (
              <form
                className="space-y-1.5"
                onSubmit={(e) => { e.preventDefault(); confirmName(); }}
              >
                <label className="block text-[11px] text-muted-foreground" htmlFor="review-author">
                  Your name (shown with your comments)
                </label>
                <div className="flex gap-1.5">
                  <Input
                    id="review-author"
                    autoFocus
                    value={nameDraft}
                    maxLength={80}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="h-7 text-xs"
                  />
                  <Button type="submit" size="sm" className="h-7" disabled={!nameDraft.trim()}>OK</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => setNamePromptOpen(false)}>Cancel</Button>
                </div>
              </form>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  className={cn('h-7 flex-1', activeTool === 'annotate' ? '' : 'bg-amber-500 hover:bg-amber-500/90 text-white')}
                  variant={activeTool === 'annotate' ? 'outline' : 'default'}
                  disabled={busy}
                  onClick={startCommenting}
                >
                  <MessageSquarePlus className="h-3.5 w-3.5 mr-1" />
                  {activeTool === 'annotate' ? 'Click on the model… (stop)' : 'Add comment'}
                </Button>
                {role === 'guest' && authorName && (
                  <button
                    type="button"
                    className="text-[10px] text-muted-foreground underline truncate max-w-[90px]"
                    title="Change name"
                    onClick={() => { setNameDraft(authorName); setNamePromptOpen(true); }}
                  >
                    {authorName}
                  </button>
                )}
              </div>
            )
          )}

          {comments.length > 0 && (
            <ul className="max-h-[40vh] overflow-y-auto divide-y divide-zinc-200/70 dark:divide-zinc-800/70 -mx-1">
              {comments.map((c, i) => {
                const done = meta.get(c.id)?.status === 'done';
                return (
                  <li key={c.id} className="flex items-start gap-2 px-1 py-1.5">
                    <button
                      type="button"
                      className="flex-1 min-w-0 text-left"
                      onClick={() => zoomToComment(c.id)}
                      title="Show in model"
                    >
                      <div className={cn('truncate', done && 'line-through text-muted-foreground')}>
                        <span className="text-muted-foreground mr-1">{i + 1}.</span>
                        {c.note || '(no text)'}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">
                        {c.authorName || 'Guest'} · {formatDate(c.createdAt)}
                      </div>
                    </button>
                    {role === 'owner' ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 shrink-0"
                        title={done ? 'Reopen' : 'Mark done'}
                        onClick={() => void setCommentStatus(c.id, done ? 'open' : 'done')}
                      >
                        {done ? <RotateCcw className="h-3 w-3" /> : <Check className="h-3 w-3" />}
                      </Button>
                    ) : done ? (
                      <Check className="h-3 w-3 mt-1 text-emerald-600 shrink-0" aria-label="Done" />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
