/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Sign in with Cesium ion" inside the ion upload dialog (ifc.geobim.app):
 * fills the dialog's token field with an OAuth access token instead of a
 * pasted one, like the geoBIM Rhino/Revit plugins. Logic: lib/ion/ion-oauth.ts.
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { clearSessionIonToken, loadSessionIonToken, signInWithIon } from '@/lib/ion/ion-oauth';
import { useGbText } from '@/lib/geobim/geobim-text';

export function IonSignInButton({ disabled, onToken }: { disabled?: boolean; onToken: (token: string) => void }) {
  const { t } = useGbText();
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // A sign-in from earlier in this tab fills the field again.
  useEffect(() => {
    const saved = loadSessionIonToken();
    if (saved) { onToken(saved.accessToken); setSignedIn(true); }
    return () => abortRef.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = () => {
    setError(null);
    // Opened synchronously in the click, or popup blockers eat it.
    const popup = window.open('about:blank', 'ifc-geobim-ion-oauth', 'width=520,height=720');
    if (!popup || popup.closed) { setError(t('ionSignIn.blocked')); return; }
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    signInWithIon(popup, abort.signal)
      .then((token) => { onToken(token.accessToken); setSignedIn(true); })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return;
        popup.close();
        setError((err as Error)?.message || t('ionSignIn.failed'));
      })
      .finally(() => { if (abortRef.current === abort) { abortRef.current = null; setBusy(false); } });
  };

  const signOut = () => {
    clearSessionIonToken();
    onToken('');
    setSignedIn(false);
  };

  return (
    <div className="grid gap-1">
      {signedIn ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Check className="h-3.5 w-3.5 text-emerald-600" />
          <span>{t('ionSignIn.signedIn')}</span>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={signOut} disabled={disabled}>{t('ionSignIn.signOut')}</Button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={signIn} disabled={disabled || busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <LogIn className="h-4 w-4 mr-2" />}
            {t('ionSignIn.button')}
          </Button>
          {busy && (
            <Button type="button" variant="ghost" size="sm" onClick={() => { abortRef.current?.abort(); setBusy(false); }}>{t('ionSignIn.cancel')}</Button>
          )}
          <span className="text-xs text-muted-foreground">{t('ionSignIn.or')}</span>
        </div>
      )}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
