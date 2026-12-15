/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Owner side of review links (ifc.geobim.app), modelled on geoBIM.app's
 * scenes-share.js: sign in with the geoBIM.app account, upload the open
 * model(s), create a link (`/s/<token>`, optional label / expiry / start
 * view), list links with their comment count, revoke.
 *
 * Every create/revoke also mirrors the link state to Firestore
 * `ifc_share_comments/<token>` {label, revoked, expiresAt, createdAt} — the
 * comment rules read it (`shareOpen()`). Opening the dialog re-syncs that
 * mirror for all links, so a failed write heals on the next visit.
 */

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Link2, Loader2, LogOut, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useViewerStore } from '@/store';
import { exportModelStep } from '@/lib/export/model-step-export';
import { mapStepSchema } from '@/lib/export/artifact-naming';

/** The review link loads STEP IFC; IFC5 (IFCX) models are not offered. */
const isStepSchema = (schemaVersion: string | undefined) => schemaVersion !== 'IFC5';
import { getFirebase, isReviewSharingConfigured, SHARE_COMMENTS_COLLECTION } from '@/lib/share/firebase';
import { createShare, listShares, revokeShare, uploadModel, type ShareInfo } from '@/lib/share/share-api';
import { currentCamera } from '@/lib/share/share-session';

interface ReviewShareDialogProps {
  trigger?: React.ReactNode;
}

async function idToken(): Promise<string> {
  const { auth } = await getFirebase();
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  return user.getIdToken();
}

/** Bytes to upload: the file as opened (exact), else a re-serialization. */
async function modelBytes(modelId: string): Promise<{ bytes: Uint8Array; name: string }> {
  const state = useViewerStore.getState();
  const model = state.models.get(modelId);
  if (!model?.ifcDataStore) throw new Error('Model not loaded');
  if (model.sourceFile) {
    return { bytes: new Uint8Array(await model.sourceFile.arrayBuffer()), name: model.sourceFile.name || model.name };
  }
  // Same re-serialization as the Cesium ion upload (CesiumIonExportDialog).
  const result = await exportModelStep({
    modelId,
    dataStore: model.ifcDataStore,
    mutationView: state.getMutationView(modelId) ?? undefined,
    options: {
      schema: mapStepSchema(model.ifcDataStore.schemaVersion ?? ''),
      includeGeometry: true, applyMutations: true, visibleOnly: false,
      georefMutations: state.georefMutations.get(modelId) ?? undefined,
      application: 'ifc.geoBIM.app', description: 'Shared from ifc.geoBIM.app for review',
    },
    scheduleState: {
      scheduleData: state.scheduleData, scheduleIsEdited: state.scheduleIsEdited,
      scheduleSourceModelId: state.scheduleSourceModelId, loadedModelCount: state.models.size,
    },
  });
  const bytes = typeof result.content === 'string' ? new TextEncoder().encode(result.content) : result.content;
  const name = /\.ifc$/i.test(model.name) ? model.name : `${model.name}.ifc`;
  return { bytes, name };
}

async function mirrorLinkState(share: ShareInfo): Promise<void> {
  const { db, fs } = await getFirebase();
  await fs.setDoc(fs.doc(db, SHARE_COMMENTS_COLLECTION, share.token), {
    label: share.label,
    revoked: share.state !== 'active',
    expiresAt: share.expiresAt ? fs.Timestamp.fromDate(new Date(share.expiresAt)) : null,
    createdAt: share.createdAt ?? null,
    app: 'ifc-geobim',
  }, { merge: true });
}

async function commentCount(token: string): Promise<number | null> {
  try {
    const { db, fs } = await getFirebase();
    const snap = await fs.getCountFromServer(fs.collection(db, SHARE_COMMENTS_COLLECTION, token, 'comments'));
    return snap.data().count;
  } catch {
    return null;
  }
}

export function ReviewShareDialog({ trigger }: ReviewShareDialogProps) {
  const [open, setOpen] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [label, setLabel] = useState('');
  const [expires, setExpires] = useState('');
  const [withView, setWithView] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [copied, setCopied] = useState<string | null>(null);

  const models = useViewerStore((s) => s.models);
  const shareable = Array.from(models.values()).filter(
    (m) => m.ifcDataStore && isStepSchema(m.ifcDataStore.schemaVersion),
  );
  const configured = isReviewSharingConfigured();

  const refresh = useCallback(async () => {
    try {
      const list = await listShares(await idToken());
      setShares(list);
      // Heal the Firestore mirror the comment rules depend on; count comments.
      void Promise.allSettled(list.map(mirrorLinkState));
      const entries = await Promise.all(list.map(async (s) => [s.token, await commentCount(s.token)] as const));
      setCounts(Object.fromEntries(entries));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!open || !configured) return;
    let cancelled = false;
    void (async () => {
      const { auth } = await getFirebase();
      await auth.authStateReady();
      if (cancelled) return;
      setUserEmail(auth.currentUser?.email ?? null);
      setAuthReady(true);
      if (auth.currentUser) void refresh();
    })().catch((err) => setError((err as Error).message));
    return () => { cancelled = true; };
  }, [open, configured, refresh]);

  const signIn = async () => {
    setBusy('signin'); setError(null);
    try {
      const { auth, authMod } = await getFirebase();
      const cred = await authMod.signInWithEmailAndPassword(auth, email.trim(), password);
      setUserEmail(cred.user.email);
      setPassword('');
      void refresh();
    } catch (err) {
      setError((err as { code?: string }).code === 'auth/invalid-credential' ? 'Wrong email or password.' : (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    const { auth, authMod } = await getFirebase();
    await authMod.signOut(auth);
    setUserEmail(null);
    setShares([]);
  };

  const create = async () => {
    setError(null);
    try {
      const token = await idToken();
      const uploaded: { id: string; name: string }[] = [];
      for (const m of shareable) {
        setBusy(`Preparing ${m.name}…`);
        const { bytes, name } = await modelBytes(m.id);
        const id = await uploadModel(token, bytes, name, (f) => setBusy(`Uploading ${name}… ${Math.round(f * 100)}%`));
        uploaded.push({ id, name });
      }
      setBusy('Creating link…');
      const res = await createShare(await idToken(), {
        models: uploaded,
        label: label.trim(),
        expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
        camera: withView ? currentCamera() : null,
      });
      await mirrorLinkState(res.share);
      setLabel('');
      setExpires('');
      await refresh();
      await copy(res.share);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (share: ShareInfo) => {
    setBusy('Revoking…'); setError(null);
    try {
      await revokeShare(await idToken(), share.token);
      await mirrorLinkState({ ...share, state: 'revoked' });
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const linkUrl = (share: ShareInfo) => `${window.location.origin}${share.path}`;

  const copy = async (share: ShareInfo) => {
    try {
      await navigator.clipboard.writeText(linkUrl(share));
      setCopied(share.token);
      window.setTimeout(() => setCopied((c) => (c === share.token ? null : c)), 1500);
    } catch { /* clipboard blocked — the link is visible to copy by hand */ }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Review link</DialogTitle>
          <DialogDescription>
            Share the open model with a customer through its own link. They can view it and add comment
            pins without an account; you see their comments live and can mark them done.
          </DialogDescription>
        </DialogHeader>

        {!configured ? (
          <p className="text-sm text-muted-foreground">
            Review links are not configured in this build (VITE_FIREBASE_API_KEY / VITE_FIREBASE_APP_ID).
          </p>
        ) : !authReady ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : !userEmail ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void signIn(); }}>
            <p className="text-sm text-muted-foreground">Sign in with your geoBIM.app account.</p>
            <div className="space-y-1">
              <Label htmlFor="review-email">Email</Label>
              <Input id="review-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="review-password">Password</Label>
              <Input id="review-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <Button type="submit" disabled={busy !== null || !email || !password}>
              {busy === 'signin' && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Sign in
            </Button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Signed in as {userEmail}</span>
              <Button variant="ghost" size="sm" className="h-7" onClick={() => void signOut()}>
                <LogOut className="h-3.5 w-3.5 mr-1" />Sign out
              </Button>
            </div>

            <div className="space-y-3 rounded-md border p-3">
              <div className="text-sm font-medium">New link</div>
              <div className="text-xs text-muted-foreground">
                {shareable.length === 0
                  ? 'Open an IFC model first.'
                  : `Models: ${shareable.map((m) => m.name).join(', ')} (uploaded as opened)`}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="review-label">Name (optional)</Label>
                  <Input id="review-label" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Bridge north – design review" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="review-expires">Expires (optional)</Label>
                  <Input id="review-expires" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="review-view" checked={withView} onCheckedChange={setWithView} />
                <Label htmlFor="review-view" className="text-xs">Open the link at the current view</Label>
              </div>
              <Button onClick={() => void create()} disabled={busy !== null || shareable.length === 0}>
                {busy && busy !== 'signin' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Link2 className="h-4 w-4 mr-2" />}
                {busy && busy !== 'signin' ? busy : 'Create link and copy'}
              </Button>
            </div>

            {shares.length > 0 && (
              <ul className="max-h-[36vh] overflow-y-auto divide-y rounded-md border text-xs">
                {shares.map((s) => (
                  <li key={s.token} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{s.label || s.models.map((m) => m.name).join(', ')}</div>
                      <div className="text-muted-foreground">
                        {s.state === 'active' ? 'active' : s.state}
                        {s.expiresAt && s.state === 'active' && ` · until ${new Date(s.expiresAt).toLocaleDateString()}`}
                        {counts[s.token] != null && ` · ${counts[s.token]} comment${counts[s.token] === 1 ? '' : 's'}`}
                      </div>
                    </div>
                    {s.state === 'active' && (
                      <>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="Copy link" onClick={() => void copy(s)}>
                          {copied === s.token ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="Open (see comments live)" asChild>
                          <a href={linkUrl(s)} target="_blank" rel="noopener"><ExternalLink className="h-3.5 w-3.5" /></a>
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-red-600" title="Revoke" disabled={busy !== null} onClick={() => void revoke(s)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
