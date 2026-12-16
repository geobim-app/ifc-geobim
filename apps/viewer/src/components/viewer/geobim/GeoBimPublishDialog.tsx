/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Publish model" (ifc.geobim.app): the upload of the geoBIM plugins for
 * Revit and Rhino in the browser, to geoBIM.app or to Cesium ion in one
 * dialog, with "where the model lies" as its second page.
 *
 * geoBIM.app: lib/geobim/geobim-api.ts (account or plugin token, the same
 * link again by replacing). Cesium ion: lib/geobim/ion-publish.ts with the
 * upstream uploader, OAuth sign-in from lib/ion/ion-oauth.ts. Location:
 * GeoBimLocationPage + lib/geobim/place-model.ts.
 *
 * Mounted once by GeoBimPublishHost; opened through lib/geobim/publish-store.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, LogOut, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useViewerStore } from '@/store';
import { getFirebase, isReviewSharingConfigured } from '@/lib/share/firebase';
import { isStepSchema, modelHasSessionEdits, modelIfcBytes } from '@/lib/share/model-bytes';
import {
  GEOBIM_SERVERS, type GeoBimServerId, GeoBimApiError, isValidSlug, jobStatus, loadPluginToken,
  loadServerId, modelUrl, rememberSlug, rememberedSlug, savePluginToken, saveServerId, serverUrl, uploadModel, whoAmI,
} from '@/lib/geobim/geobim-api';
import { IonUploadError, ionAssetUrl } from '@/lib/geo/cesium-ion-upload';
import { IonPublishRefused, publishToIon } from '@/lib/geobim/ion-publish';
import { readModelLocation } from '@/lib/geobim/model-location';
import { crsInfo, formatMapValue, northFromLine } from '@/lib/geobim/place-model';
import { useGbText, type GbTextKey } from '@/lib/geobim/geobim-text';
import { hideGeoBimPublish, setGeoBimPublishPage, useGeoBimPublishStore } from '@/lib/geobim/publish-store';
import {
  GB_ICONS, GbBody, GbButton, GbCallout, GbCard, GbCheck, GbChoice, GbDot, GbField, GbFooter, GbHeader, GbHint, GbInput, GbSelect,
} from './gb-ui';
import { IonSignInButton } from './IonSignInButton';
import { GeoBimLocationPage, newLocationDraft, type LocationDraft } from './GeoBimLocationPage';
import { useModelPointPick } from './use-model-point-pick';

const POLL_MS = 3000;
const TARGET_KEY = 'ifc-geobim:publish-target';

type Target = 'geobim' | 'ion';

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'converting'; slug: string; jobId: string; text: string }
  | { kind: 'done'; slug: string; replaced: boolean; warning?: string }
  | { kind: 'ion-done'; assetId: number }
  | { kind: 'failed'; text: string; assetId?: number };

function loadTarget(): Target {
  try { return localStorage.getItem(TARGET_KEY) === 'ion' ? 'ion' : 'geobim'; } catch { return 'geobim'; }
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '');

export function GeoBimPublishDialog() {
  const { t } = useGbText();
  const open = useGeoBimPublishStore(s => s.open);
  const page = useGeoBimPublishStore(s => s.page);
  const entry = useGeoBimPublishStore(s => s.entry);

  // ---------------------------------------------------------------- model
  const models = useViewerStore(s => s.models);
  const activeModelId = useViewerStore(s => s.activeModelId);
  const georefMutations = useViewerStore(s => s.georefMutations);
  const uploadable = useMemo(() => Array.from(models.entries())
    .filter(([, m]) => m.ifcDataStore && isStepSchema(m.ifcDataStore.schemaVersion))
    .map(([id, m]) => ({ id, name: m.name })), [models]);
  const [modelId, setModelId] = useState('');
  const model = uploadable.find(m => m.id === modelId) ?? null;
  useEffect(() => {
    if (!open || uploadable.some(m => m.id === modelId)) return;
    setModelId((uploadable.find(m => m.id === activeModelId) ?? uploadable[0])?.id ?? '');
  }, [open, uploadable, modelId, activeModelId]);
  // Recomputed when the georeferencing changes (this dialog's own edits included).
  const location = useMemo(() => (modelId ? readModelLocation(modelId) : null), [modelId, georefMutations]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- target and common fields
  const [target, setTargetState] = useState<Target>(loadTarget);
  const setTarget = (v: Target) => { setTargetState(v); try { localStorage.setItem(TARGET_KEY, v); } catch { /* private mode */ } setPhase({ kind: 'idle' }); };
  const [name, setName] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [locationJustSet, setLocationJustSet] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // ---------------------------------------------------------------- geoBIM.app access
  const [serverId, setServerId] = useState<GeoBimServerId>(loadServerId);
  const server = serverUrl(serverId);
  const accountPossible = isReviewSharingConfigured();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState(loadPluginToken);
  const [rememberToken, setRememberToken] = useState(() => loadPluginToken() !== '');
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [replace, setReplace] = useState(false);
  const [slug, setSlug] = useState('');

  // ---------------------------------------------------------------- Cesium ion access
  const [ionToken, setIonToken] = useState('');
  const [ionTokenField, setIonTokenField] = useState(false);
  const [ionPhaseKey, setIonPhaseKey] = useState<GbTextKey | null>(null);

  // Name and the remembered geoBIM.app slug follow the model and server.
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

  const message = useCallback((err: unknown): string => {
    if (err instanceof GeoBimApiError) {
      if (err.status === 401) return t('publish.notAccepted', { message: err.message });
      if (err.status === 403) return t('publish.notAllowed', { message: err.message });
      return err.message;
    }
    return (err as Error)?.message || String(err);
  }, [t]);

  const credential = useCallback(async (): Promise<string> => {
    if (accountEmail) {
      const { auth } = await getFirebase();
      if (auth.currentUser) return auth.currentUser.getIdToken();
    }
    const v = token.trim();
    if (!v) throw new Error(t('publish.needCredential'));
    return v;
  }, [accountEmail, token, t]);

  const signIn = async () => {
    setPhase({ kind: 'busy', text: '…' });
    try {
      const { auth, authMod } = await getFirebase();
      const cred = await authMod.signInWithEmailAndPassword(auth, email.trim(), password);
      setAccountEmail(cred.user.email);
      setPassword('');
      setPhase({ kind: 'idle' });
    } catch (err) {
      setPhase({ kind: 'failed', text: (err as { code?: string }).code === 'auth/invalid-credential' ? t('publish.wrongLogin') : message(err) });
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
      const via = who.via === 'plugin-token' ? `${t('publish.viaToken')}${who.label ? ` „${who.label}“` : ''}` : (accountEmail ?? 'account');
      setCheck({ ok: true, text: t('publish.connected', { host: new URL(server).host, via }) });
      if (rememberToken && token.trim() && !accountEmail) savePluginToken(token.trim());
    } catch (err) {
      setCheck({ ok: false, text: message(err) });
    }
  };

  // ---------------------------------------------------------------- uploads
  const pollGeobim = async (cred: string, jobId: string, uploadedSlug: string, replaced: boolean, signal: AbortSignal) => {
    for (;;) {
      await new Promise(r => window.setTimeout(r, POLL_MS));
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
      if (s.status === 'error') { setPhase({ kind: 'failed', text: t('publish.convertFailed', { message: s.message ?? '?' }) }); return; }
      setPhase({ kind: 'converting', slug: uploadedSlug, jobId, text: s.status === 'queued' ? t('publish.waiting') : `${t('publish.converting')}${s.warning ? ` (${s.warning})` : ''}` });
    }
  };

  const uploadGeobim = async (abort: AbortController) => {
    if (!model) return;
    const replaceSlug = replace ? slug.trim() : '';
    if (replace && !isValidSlug(replaceSlug)) { setPhase({ kind: 'failed', text: t('publish.badSlug') }); return; }
    const cred = await credential();
    if (rememberToken && token.trim() && !accountEmail) savePluginToken(token.trim());
    setPhase({ kind: 'busy', text: t('publish.preparing', { name: model.name }) });
    const { bytes, name: fileName } = await modelIfcBytes(model.id, {
      application: 'ifc.geoBIM.app', description: 'Uploaded from ifc.geoBIM.app to geoBIM.app', includeEdits: true,
    });
    if (abort.signal.aborted) return;
    setPhase({ kind: 'busy', text: t('publish.uploading', { name: fileName, percent: 0 }) });
    const res = await uploadModel({
      server, credential: cred, bytes, fileName, name: name.trim() || baseName(model.name),
      replaceSlug: replaceSlug || undefined, signal: abort.signal,
      onProgress: f => setPhase({ kind: 'busy', text: t('publish.uploading', { name: fileName, percent: Math.round(f * 100) }) }),
    });
    rememberSlug(server, model.name, res.slug);
    setSlug(res.slug);
    setReplace(true);
    if (res.status === 'done') { setPhase({ kind: 'done', slug: res.slug, replaced: res.replaced }); return; }
    setPhase({ kind: 'converting', slug: res.slug, jobId: res.jobId, text: t('publish.waiting') });
    await pollGeobim(cred, res.jobId, res.slug, res.replaced, abort.signal);
  };

  const uploadIon = async (abort: AbortController) => {
    if (!model) return;
    if (!ionToken.trim()) { setPhase({ kind: 'failed', text: t('publish.ion.needToken') }); return; }
    setPhase({ kind: 'busy', text: t('publish.ion.phase.serialize') });
    try {
      const res = await publishToIon({
        modelId: model.id, token: ionToken.trim(), name: name.trim() || baseName(model.name), signal: abort.signal,
        onPhase: p => { const key = `publish.ion.phase.${p}` as GbTextKey; setIonPhaseKey(key); setPhase({ kind: 'busy', text: t(key) }); },
      });
      setPhase({ kind: 'ion-done', assetId: res.assetId });
    } catch (err) {
      if (abort.signal.aborted) throw err;
      if (err instanceof IonPublishRefused) {
        const key = ({ streaming: 'publish.ion.refused.streaming', retained: 'publish.ion.refused.retained', 'no-model': 'publish.ion.refused.noModel', warnings: 'publish.ion.refused.warnings', textures: 'publish.ion.refused.textures' } as const)[err.reason];
        setPhase({ kind: 'failed', text: t(key, { count: err.count }) });
        return;
      }
      if (err instanceof IonUploadError) {
        const text = err.reason === 'authorization' ? t('publish.ion.failedAuth') : t('publish.ion.failed', { phase: err.phase, status: err.status ?? '—' });
        setPhase({ kind: 'failed', text, assetId: err.assetId });
        return;
      }
      throw err;
    } finally {
      setIonPhaseKey(null);
    }
  };

  const upload = async () => {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      if (target === 'geobim') await uploadGeobim(abort);
      else await uploadIon(abort);
    } catch (err) {
      if (abort.signal.aborted) { setPhase({ kind: 'idle' }); return; }
      setPhase({ kind: 'failed', text: message(err) });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  // Closing cancels a running upload (geoBIM.app keeps converting what it already has).
  useEffect(() => {
    if (open) return;
    abortRef.current?.abort();
    abortRef.current = null;
  }, [open]);

  // ---------------------------------------------------------------- location page and picking
  const [draft, setDraftState] = useState<LocationDraft | null>(null);
  const setDraft = useCallback((update: (d: LocationDraft) => LocationDraft) => setDraftState(d => (d ? update(d) : d)), []);
  useEffect(() => {
    // Closed: forget the draft, so the next opening starts from the model's location as it is then.
    if (!open) setDraftState(null);
    else if (page === 'location' && modelId && draft?.modelId !== modelId) setDraftState(newLocationDraft(modelId));
  }, [open, page, modelId, draft?.modelId]);
  const openLocation = () => { if (modelId) setDraftState(newLocationDraft(modelId)); setLocationJustSet(false); setGeoBimPublishPage('location'); };
  const leaveLocation = () => { if (entry === 'location') hideGeoBimPublish(); else setGeoBimPublishPage('upload'); };
  const { picking, start: startPick, cancel: cancelPick } = useModelPointPick();
  const onPick = (count: 1 | 2) => startPick(count, ({ points, frameOf }) => {
    if (count === 1) setDraft(d => ({ ...d, picked: points[0], pickedFrame: frameOf, refMode: 'picked' }));
    else {
      const north = northFromLine(points[0], points[1]);
      if (north !== null) setDraft(d => ({ ...d, northText: String(north) }));
    }
  }, () => { /* the dialog simply comes back */ });

  // ---------------------------------------------------------------- render
  const running = phase.kind === 'busy' || phase.kind === 'converting';
  const hasGeobimCredential = Boolean(accountEmail || token.trim());
  const edited = model ? modelHasSessionEdits(model.id) : false;
  const locationKind: 'ok' | 'warn' | 'error' = location ? 'ok' : target === 'ion' ? 'error' : 'warn';
  const canUpload = !!model && !running && (target === 'geobim' ? hasGeobimCredential : !!ionToken.trim() && !!location);

  const locationSummary = location
    ? location.epsg
      ? t('publish.location.summary', {
        crs: crsInfo(location.epsg)?.short ?? `EPSG:${location.epsg}`,
        e: formatMapValue(location.e, location.epsg), n: formatMapValue(location.n, location.epsg),
        h: location.h.toFixed(2), north: Number(location.northDeg.toFixed(3)),
      })
      : t('publish.location.unknownCrs', { crs: location.crsName || '?' })
    : null;

  const uploadPage = (
    <>
      <GbHeader icon={target === 'ion' ? 'ion' : 'geobim'} title={t('publish.title')} subtitle={model?.name ?? t('publish.subtitle')} />
      <GbBody>
        {uploadable.length === 0 ? <GbCallout kind="info">{t('publish.noModel')}</GbCallout> : (
          <>
            <GbCard title={t('publish.target')}>
              <div role="radiogroup" aria-label={t('publish.target')} className="flex gap-2.5">
                <GbChoice selected={target === 'geobim'} icon="geobim" title={t('publish.target.geobim')} text={t('publish.target.geobimText')} onSelect={() => setTarget('geobim')} disabled={running} />
                <GbChoice selected={target === 'ion'} icon="ion" title={t('publish.target.ion')} text={t('publish.target.ionText')} onSelect={() => setTarget('ion')} disabled={running} />
              </div>
            </GbCard>

            <GbCard title={t('publish.model')}>
              <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5">
                {uploadable.length > 1 && (
                  <>
                    <label htmlFor="gb-model" className="text-[12px] font-medium">{t('publish.model')}</label>
                    <GbSelect id="gb-model" value={modelId} disabled={running} onChange={e => setModelId(e.target.value)}>
                      {uploadable.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </GbSelect>
                  </>
                )}
                <label htmlFor="gb-name" className="text-[12px] font-medium">{t('publish.name')}</label>
                <GbInput id="gb-name" maxLength={120} value={name} disabled={running} onChange={e => setName(e.target.value)} />
              </div>
              <GbHint className="mt-2">{edited ? t('publish.edited') : t('publish.asOpened')}</GbHint>
            </GbCard>

            <GbCard title={t('publish.location')} aside={(
              <GbButton onClick={openLocation} disabled={running || !model}>{location ? t('publish.location.change') : t('publish.location.set')}</GbButton>
            )}>
              <div className="flex items-start gap-2 text-[12.5px]">
                <span className="mt-[5px]"><GbDot kind={locationKind} /></span>
                <span className={location ? 'font-mono tabular-nums' : ''}>
                  {locationSummary ?? (target === 'ion' ? t('publish.location.noneIon') : t('publish.location.noneGeobim'))}
                </span>
              </div>
              {locationJustSet && <GbCallout kind="ok" className="mt-2.5 mb-0">{t('publish.location.justSet')}</GbCallout>}
            </GbCard>

            {target === 'geobim' ? (
              <GbCard title={t('publish.geobim.account')}>
                <GbField label={t('publish.server')} htmlFor="gb-server">
                  <GbSelect id="gb-server" value={serverId} disabled={running}
                    onChange={e => { const v = e.target.value as GeoBimServerId; setServerId(v); saveServerId(v); setCheck(null); }}>
                    {GEOBIM_SERVERS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </GbSelect>
                </GbField>
                {accountEmail ? (
                  <div className="mb-3 flex items-center justify-between text-[12.5px]">
                    <span>{t('publish.signedInAs', { email: accountEmail })}</span>
                    <GbButton variant="link" onClick={() => void signOut()} disabled={running}><LogOut className="h-3.5 w-3.5" />{t('publish.signOut')}</GbButton>
                  </div>
                ) : (
                  <>
                    {accountPossible && (
                      <form className="mb-3 grid grid-cols-[1fr_1fr_auto] gap-2" onSubmit={e => { e.preventDefault(); void signIn(); }}>
                        <GbInput aria-label={t('publish.email')} placeholder={t('publish.email')} type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} />
                        <GbInput aria-label={t('publish.password')} placeholder={t('publish.password')} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
                        <GbButton type="submit" disabled={running || !email || !password}>{t('publish.signIn')}</GbButton>
                      </form>
                    )}
                    <GbField label={accountPossible ? t('publish.orToken') : t('publish.token')} htmlFor="gb-token" hint={t('publish.tokenHint')}>
                      <GbInput id="gb-token" type="password" autoComplete="off" spellCheck={false} placeholder="gbp_…" value={token}
                        onChange={e => { setToken(e.target.value); setCheck(null); }} />
                    </GbField>
                    <div className="mb-3">
                      <GbCheck id="gb-remember" checked={rememberToken} onChange={v => { setRememberToken(v); if (!v) savePluginToken(''); }}>{t('publish.rememberToken')}</GbCheck>
                    </div>
                  </>
                )}
                <div className="flex items-center gap-2.5">
                  <GbButton onClick={() => void testConnection()} disabled={running || !hasGeobimCredential}>{t('publish.test')}</GbButton>
                  {check && <span className="flex items-center gap-1.5 text-[12px]"><GbDot kind={check.ok ? 'ok' : 'error'} />{check.text}</span>}
                </div>
                <div className="mt-3 border-t border-[#DDE2E7] pt-3 dark:border-[#3A4149]">
                  <GbCheck id="gb-replace" checked={replace} onChange={setReplace} disabled={running}>{t('publish.replace')}</GbCheck>
                  {replace ? (
                    <GbInput aria-label={t('publish.replaceId')} className="mt-2 font-mono text-[12px]" placeholder="bruecke_nord_tiled"
                      value={slug} onChange={e => setSlug(e.target.value.trim())} disabled={running} />
                  ) : <GbHint className="mt-1.5">{t('publish.newModel')}</GbHint>}
                </div>
              </GbCard>
            ) : (
              <GbCard title={t('publish.ion.account')}>
                <IonSignInButton disabled={running} onToken={setIonToken} />
                <div className="mt-2.5">
                  {ionTokenField ? (
                    <GbField label={t('publish.ion.token')} htmlFor="gb-ion-token" hint={(
                      <>{t('publish.ion.tokenHint')}{' '}<a className="underline" href="https://ion.cesium.com/tokens" target="_blank" rel="noopener noreferrer">{t('publish.ion.createToken')}</a></>
                    )}>
                      <GbInput id="gb-ion-token" type="password" autoComplete="off" spellCheck={false} value={ionToken} disabled={running} onChange={e => setIonToken(e.target.value)} />
                    </GbField>
                  ) : (
                    <GbButton variant="link" className="text-[12px]" onClick={() => setIonTokenField(true)}>{t('publish.ion.pasteToken')}</GbButton>
                  )}
                </div>
              </GbCard>
            )}

            {phase.kind === 'converting' && <GbCallout kind="info">{t('publish.convertingNote')}</GbCallout>}
            {phase.kind === 'done' && (
              <GbCallout kind="ok">
                <div>{phase.replaced ? t('publish.replacedGeobim') : t('publish.doneGeobim')}</div>
                <a className="mt-1 inline-flex items-center gap-1 font-medium underline" href={modelUrl(server, phase.slug)} target="_blank" rel="noopener noreferrer">
                  {t('publish.openGeobim')}<ExternalLink className="h-3.5 w-3.5" />
                </a>
                {phase.warning && <div className="mt-1">{phase.warning}</div>}
              </GbCallout>
            )}
            {phase.kind === 'ion-done' && (
              <GbCallout kind="ok">
                <div>{t('publish.ion.done')}</div>
                <a className="mt-1 inline-flex items-center gap-1 font-medium underline" href={ionAssetUrl(phase.assetId)} target="_blank" rel="noopener noreferrer">
                  {t('publish.ion.open')}<ExternalLink className="h-3.5 w-3.5" />
                </a>
              </GbCallout>
            )}
            {phase.kind === 'failed' && (
              <GbCallout kind="error">
                <div>{phase.text}</div>
                {phase.assetId !== undefined && (
                  <a className="mt-1 inline-flex items-center gap-1 underline" href={ionAssetUrl(phase.assetId)} target="_blank" rel="noopener noreferrer">
                    {t('publish.ion.open')}<ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </GbCallout>
            )}
          </>
        )}
      </GbBody>
      <GbFooter left={running ? (
        <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />{phase.kind === 'busy' || phase.kind === 'converting' ? phase.text : ionPhaseKey ? t(ionPhaseKey) : ''}</span>
      ) : null}>
        {running ? (
          <GbButton onClick={() => { abortRef.current?.abort(); setPhase({ kind: 'idle' }); }}>
            {phase.kind === 'converting' ? t('publish.stopWaiting') : t('publish.cancel')}
          </GbButton>
        ) : (
          <GbButton onClick={hideGeoBimPublish}>{t('publish.close')}</GbButton>
        )}
        <GbButton variant="primary" onClick={() => void upload()} disabled={!canUpload}>
          {target === 'geobim' && replace ? t('publish.uploadReplace') : t('publish.upload')}
        </GbButton>
      </GbFooter>
    </>
  );

  const showLocation = page === 'location' && draft && model;
  return (
    <>
      <Dialog open={open && !picking} onOpenChange={o => { if (!o) hideGeoBimPublish(); }}>
        <DialogContent
          hideCloseButton
          className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[580px] flex-col gap-0 overflow-hidden rounded-xl border-[#DDE2E7] bg-[#F3F5F7] p-0 text-[#1D2329] dark:border-[#3A4149] dark:bg-[#1E2227] dark:text-[#E7EAED]"
          onInteractOutside={e => { if (running) e.preventDefault(); }}
        >
          <DialogTitle className="sr-only">{showLocation ? t('loc.title') : t('publish.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('publish.subtitle')}</DialogDescription>
          <button type="button" aria-label={t('publish.close')} onClick={hideGeoBimPublish}
            className="absolute right-4 top-4 rounded p-1 text-[#5D6873] opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-[#1B7E6D] dark:text-[#9BA6B1]">
            <X className="h-4 w-4" />
          </button>
          {showLocation ? (
            <GeoBimLocationPage
              draft={draft}
              setDraft={setDraft}
              modelName={model.name}
              onPick={onPick}
              onBack={leaveLocation}
              backLabel={entry === 'location' ? t('publish.close') : t('loc.back')}
              onApplied={() => { setLocationJustSet(true); if (entry === 'location') hideGeoBimPublish(); else setGeoBimPublishPage('upload'); }}
            />
          ) : uploadPage}
        </DialogContent>
      </Dialog>
      {open && picking && createPortal(
        <div className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center">
          <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-[#1B7E6D] bg-white px-4 py-2.5 text-[13px] shadow-lg dark:border-[#2ECFB0] dark:bg-[#282D33] dark:text-[#E7EAED]">
            <img src={GB_ICONS.origin} alt="" className="h-6 w-6" />
            <span>{picking.count === 1 ? t('loc.pickBanner1') : picking.got === 0 ? t('loc.pickBanner2a') : t('loc.pickBanner2b')}</span>
            <GbButton onClick={cancelPick}>{t('loc.pickCancel')}</GbButton>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
