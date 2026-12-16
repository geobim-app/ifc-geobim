/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Upload to geoBIM.app" (ifc.geobim.app), the browser counterpart of the
 * Rhino/Revit plugins' upload: the open IFC model goes to geoBIM.app, which
 * tiles it; a remembered slug per model replaces the previous upload, so the
 * geoBIM.app link stays the same. API: lib/geobim/geobim-api.ts.
 *
 * Credential: the geoBIM.app account (Firebase, when this build has review
 * links configured) or a plugin token created on geoBIM.app.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, LogOut, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useViewerStore } from '@/store';
import { getFirebase, isReviewSharingConfigured } from '@/lib/share/firebase';
import { isStepSchema, modelHasSessionEdits, modelIfcBytes } from '@/lib/share/model-bytes';
import {
  GEOBIM_SERVERS, type GeoBimServerId, GeoBimApiError, isFinished, isValidSlug, jobStatus, loadPluginToken,
  loadServerId, modelUrl, rememberSlug, rememberedSlug, savePluginToken, saveServerId, serverUrl, uploadModel, whoAmI,
} from '@/lib/geobim/geobim-api';

const POLL_MS = 3000;

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'converting'; slug: string; jobId: string; text: string }
  | { kind: 'done'; slug: string; replaced: boolean; warning?: string }
  | { kind: 'failed'; text: string; slug?: string };

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function message(err: unknown): string {
  if (err instanceof GeoBimApiError) {
    if (err.status === 401) return `Not accepted: ${err.message}. Check the plugin token or sign in again.`;
    if (err.status === 403) return `Not allowed: ${err.message}.`;
    return err.message;
  }
  return (err as Error)?.message || String(err);
}

interface GeoBimUploadDialogProps {
  trigger?: React.ReactNode;
}

export function GeoBimUploadDialog({ trigger }: GeoBimUploadDialogProps) {
  const [open, setOpen] = useState(false);
  const [serverId, setServerId] = useState<GeoBimServerId>(loadServerId);
  const server = serverUrl(serverId);

  // Credential: account (Firebase) first, else plugin token.
  const accountPossible = isReviewSharingConfigured();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState(loadPluginToken);
  const [rememberToken, setRememberToken] = useState(() => loadPluginToken() !== '');
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);

  const models = useViewerStore((s) => s.models);
  const activeModelId = useViewerStore((s) => s.activeModelId);
  const uploadable = Array.from(models.entries())
    .filter(([, m]) => m.ifcDataStore && isStepSchema(m.ifcDataStore.schemaVersion))
    .map(([id, m]) => ({ id, name: m.name }));
  const [modelId, setModelId] = useState('');
  const model = uploadable.find((m) => m.id === modelId) ?? null;
  const [name, setName] = useState('');
  const [replace, setReplace] = useState(false);
  const [slug, setSlug] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);

  // Pick a model when the dialog opens or the chosen one goes away.
  useEffect(() => {
    if (!open) return;
    if (!uploadable.some((m) => m.id === modelId)) {
      const next = uploadable.find((m) => m.id === activeModelId) ?? uploadable[0];
      setModelId(next?.id ?? '');
    }
  }, [open, uploadable, modelId, activeModelId]);

  // Name and remembered slug follow the chosen model and server.
  useEffect(() => {
    if (!model) return;
    setName(baseName(model.name));
    const remembered = rememberedSlug(server, model.name);
    setSlug(remembered);
    setReplace(remembered !== '');
  }, [model?.id, model?.name, server]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !accountPossible) return;
    let cancelled = false;
    void (async () => {
      const { auth } = await getFirebase();
      await auth.authStateReady();
      if (!cancelled) setAccountEmail(auth.currentUser?.email ?? null);
    })().catch(() => { /* account sign-in unavailable; the token still works */ });
    return () => { cancelled = true; };
  }, [open, accountPossible]);

  // Stop polling when the dialog closes; a running upload is cancelled.
  useEffect(() => {
    if (open) return;
    abortRef.current?.abort();
    abortRef.current = null;
  }, [open]);

  const credential = useCallback(async (): Promise<string> => {
    if (accountEmail) {
      const { auth } = await getFirebase();
      if (auth.currentUser) return auth.currentUser.getIdToken();
    }
    const t = token.trim();
    if (!t) throw new Error('Sign in or paste a plugin token first.');
    return t;
  }, [accountEmail, token]);

  const signIn = async () => {
    setPhase({ kind: 'busy', text: 'Signing in…' });
    try {
      const { auth, authMod } = await getFirebase();
      const cred = await authMod.signInWithEmailAndPassword(auth, email.trim(), password);
      setAccountEmail(cred.user.email);
      setPassword('');
      setPhase({ kind: 'idle' });
    } catch (err) {
      setPhase({ kind: 'failed', text: (err as { code?: string }).code === 'auth/invalid-credential' ? 'Wrong email or password.' : message(err) });
    }
  };

  const signOut = async () => {
    const { auth, authMod } = await getFirebase();
    await authMod.signOut(auth);
    setAccountEmail(null);
  };

  const testConnection = async () => {
    setCheck(null);
    try {
      const who = await whoAmI(server, await credential());
      const via = who.via === 'plugin-token' ? `plugin token${who.label ? ` „${who.label}“` : ''}` : (accountEmail ?? 'account');
      setCheck({ ok: true, text: `Connected to ${new URL(server).host} (${via}).` });
      if (rememberToken && token.trim() && !accountEmail) savePluginToken(token.trim());
    } catch (err) {
      setCheck({ ok: false, text: message(err) });
    }
  };

  const poll = async (cred: string, jobId: string, uploadedSlug: string, replaced: boolean, signal: AbortSignal) => {
    for (;;) {
      await new Promise((r) => window.setTimeout(r, POLL_MS));
      if (signal.aborted) return;
      let s;
      try {
        s = await jobStatus(server, cred, jobId);
      } catch (err) {
        // A Firebase ID token can expire during a long conversion; get a fresh one.
        if (err instanceof GeoBimApiError && err.status === 401 && accountEmail) { cred = await credential(); continue; }
        throw err;
      }
      if (signal.aborted) return;
      if (s.status === 'done') { setPhase({ kind: 'done', slug: uploadedSlug, replaced, warning: s.warning }); return; }
      if (s.status === 'error') { setPhase({ kind: 'failed', text: `geoBIM.app could not convert the model: ${s.message ?? 'unknown error'}`, slug: uploadedSlug }); return; }
      setPhase({ kind: 'converting', slug: uploadedSlug, jobId, text: s.status === 'queued' ? 'Waiting for conversion…' : `Converting on geoBIM.app…${s.warning ? ` (${s.warning})` : ''}` });
    }
  };

  const upload = async () => {
    if (!model) return;
    const replaceSlug = replace ? slug.trim() : '';
    if (replace && !isValidSlug(replaceSlug)) {
      setPhase({ kind: 'failed', text: 'The model to replace must be a geoBIM.app model id (lower-case letters, digits, _).' });
      return;
    }
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const cred = await credential();
      if (rememberToken && token.trim() && !accountEmail) savePluginToken(token.trim());
      setPhase({ kind: 'busy', text: `Preparing ${model.name}…` });
      const { bytes, name: fileName } = await modelIfcBytes(model.id, {
        application: 'ifc.geoBIM.app', description: 'Uploaded from ifc.geoBIM.app to geoBIM.app', includeEdits: true,
      });
      if (abort.signal.aborted) return;
      setPhase({ kind: 'busy', text: `Uploading ${fileName}… 0%` });
      const res = await uploadModel({
        server, credential: cred, bytes, fileName, name: name.trim() || baseName(model.name),
        replaceSlug: replaceSlug || undefined, signal: abort.signal,
        onProgress: (f) => setPhase({ kind: 'busy', text: `Uploading ${fileName}… ${Math.round(f * 100)}%` }),
      });
      rememberSlug(server, model.name, res.slug);
      setSlug(res.slug);
      setReplace(true);
      if (res.status === 'done') { setPhase({ kind: 'done', slug: res.slug, replaced: res.replaced }); return; }
      setPhase({ kind: 'converting', slug: res.slug, jobId: res.jobId, text: 'Waiting for conversion…' });
      await poll(cred, res.jobId, res.slug, res.replaced, abort.signal);
    } catch (err) {
      if (abort.signal.aborted) { setPhase({ kind: 'idle' }); return; }
      setPhase({ kind: 'failed', text: message(err) });
    }
  };

  const running = phase.kind === 'busy' || phase.kind === 'converting';
  const hasCredential = Boolean(accountEmail || token.trim());
  const edited = model ? modelHasSessionEdits(model.id) : false;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Upload to geoBIM.app</DialogTitle>
          <DialogDescription>
            Sends the open IFC model to geoBIM.app, like the Rhino and Revit plugins. geoBIM.app converts it to
            3D Tiles and places it by the model's georeferencing (IfcMapConversion).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
            <Label className="text-xs">Server</Label>
            <Select value={serverId} onValueChange={(v) => { setServerId(v as GeoBimServerId); saveServerId(v as GeoBimServerId); setCheck(null); }} disabled={running}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{GEOBIM_SERVERS.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          <div className="space-y-2 rounded-md border p-3">
            <div className="text-sm font-medium">Access</div>
            {accountEmail ? (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Signed in as {accountEmail}</span>
                <Button variant="ghost" size="sm" className="h-7" onClick={() => void signOut()} disabled={running}>
                  <LogOut className="h-3.5 w-3.5 mr-1" />Sign out
                </Button>
              </div>
            ) : (
              <>
                {accountPossible && (
                  <form className="grid grid-cols-[1fr_1fr_auto] gap-2" onSubmit={(e) => { e.preventDefault(); void signIn(); }}>
                    <Input aria-label="Email" placeholder="geoBIM.app email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                    <Input aria-label="Password" placeholder="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <Button type="submit" size="sm" disabled={running || !email || !password}>Sign in</Button>
                  </form>
                )}
                <div className="space-y-1">
                  <Label htmlFor="geobim-token" className="text-xs">{accountPossible ? 'or plugin token' : 'Plugin token'}</Label>
                  <Input id="geobim-token" type="password" autoComplete="off" spellCheck={false} placeholder="gbp_…"
                    value={token} onChange={(e) => { setToken(e.target.value); setCheck(null); }} />
                  <p className="text-2xs text-muted-foreground">
                    Create one on geoBIM.app under Plugin tokens, the same kind the Rhino and Revit plugins use.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="geobim-remember" checked={rememberToken}
                    onCheckedChange={(v) => { setRememberToken(v); if (!v) savePluginToken(''); }} />
                  <Label htmlFor="geobim-remember" className="text-xs">Remember the token in this browser</Label>
                </div>
              </>
            )}
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-7" onClick={() => void testConnection()} disabled={running || !hasCredential}>
                Test connection
              </Button>
              {check && <span className={`text-xs ${check.ok ? 'text-muted-foreground' : 'text-red-600 dark:text-red-400'}`}>{check.text}</span>}
            </div>
          </div>

          <div className="space-y-3 rounded-md border p-3">
            {uploadable.length === 0 ? (
              <p className="text-xs text-muted-foreground">Open an IFC model first.</p>
            ) : (
              <>
                <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
                  {uploadable.length > 1 && (
                    <>
                      <Label className="text-xs">Model</Label>
                      <Select value={modelId} onValueChange={setModelId} disabled={running}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>{uploadable.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </>
                  )}
                  <Label htmlFor="geobim-name" className="text-xs">Name</Label>
                  <Input id="geobim-name" className="h-8" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} disabled={running} />
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="geobim-replace" checked={replace} onCheckedChange={setReplace} disabled={running} />
                  <Label htmlFor="geobim-replace" className="text-xs">Replace the previous upload (same geoBIM.app link)</Label>
                </div>
                {replace && (
                  <Input aria-label="geoBIM.app model id to replace" className="h-8 font-mono text-xs" placeholder="model id, e.g. bruecke_nord_tiled"
                    value={slug} onChange={(e) => setSlug(e.target.value.trim())} disabled={running} />
                )}
                <p className="text-2xs text-muted-foreground">
                  {edited
                    ? 'Edits from this session are included: the model is exported again before upload.'
                    : 'The file is uploaded as opened.'}
                </p>
                <Button onClick={() => void upload()} disabled={running || !hasCredential || !model}>
                  {running ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                  {running ? phase.text : replace ? 'Upload and replace' : 'Upload'}
                </Button>
                {running && (
                  <Button variant="ghost" size="sm" className="ml-2" onClick={() => { abortRef.current?.abort(); setPhase({ kind: 'idle' }); }}>
                    {phase.kind === 'converting' ? 'Stop waiting' : 'Cancel'}
                  </Button>
                )}
              </>
            )}
          </div>

          {phase.kind === 'converting' && (
            <p className="text-xs text-muted-foreground">
              Uploaded. geoBIM.app converts in the background; closing this dialog does not stop it.
            </p>
          )}
          {phase.kind === 'done' && (
            <div className="flex items-center gap-2 text-sm">
              <Check className="h-4 w-4 text-emerald-600" />
              <span>{phase.replaced ? 'Replaced on geoBIM.app.' : 'Uploaded to geoBIM.app.'}</span>
              <Button variant="link" size="sm" className="h-auto p-0" asChild>
                <a href={modelUrl(server, phase.slug)} target="_blank" rel="noopener noreferrer">
                  Open in geoBIM.app<ExternalLink className="h-3.5 w-3.5 ml-1" />
                </a>
              </Button>
            </div>
          )}
          {phase.kind === 'done' && phase.warning && <p className="text-xs text-amber-600">{phase.warning}</p>}
          {phase.kind === 'failed' && <p className="text-sm text-red-600 dark:text-red-400">{phase.text}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
