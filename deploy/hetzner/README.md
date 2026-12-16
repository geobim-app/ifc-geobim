# Deploy ifc.geobim.app (Hetzner)

ifc.geobim.app wird **auf dem Server gebaut**: Apache liefert
`/var/www/ifclite-fork/apps/viewer/dist` direkt aus. Vercel spielt keine Rolle.

```
lokal ändern → Commit → git push (sync/upstream-2026-12)
  → ssh ifc-deploy deploy     → ifc.geobim.app
```

Ein eigener Schlüssel (`~/.ssh/ifc_geobim_deploy`) darf per Forced Command nur
drei Befehle auslösen, keine Shell, keine Weiterleitungen:

| Befehl | Wirkung |
|---|---|
| `ssh ifc-deploy status` | nur lesen: Commit, Branch, lokale Änderungen, Alter von `dist`, ob der Ion-Token gesetzt ist, und welcher Commit tatsächlich ausgeliefert wird (`dist/.build-commit`; nach `rollback` steht dort `ACHTUNG … Build ≠ HEAD`) |
| `ssh ifc-deploy deploy` | `git fetch` + `merge --ff-only` von `origin/sync/upstream-2026-12`, `pnpm install`, WASM (`build:wasm`) und Workspace-Pakete neu bauen, Viewer nach `dist.next` bauen (alte Chunks ≤ 14 Tage bleiben für offene Tabs erhalten), dann Tausch mit `dist` (alter Stand bleibt als `dist.prev`) |
| `ssh ifc-deploy rollback` | `dist` und `dist.prev` zurücktauschen |

Die Seite bleibt während des Builds erreichbar; getauscht wird erst danach.

## Einrichtung (einmalig, auf dem Server als root)

### 1. Skripte hochladen (vom PC, PowerShell)

```powershell
cd C:\Users\christof\Documents\git\ifc-geobim\deploy\hetzner
scp ifc-geobim-deploy ifc-geobim-deploy-ssh root@168.119.232.12:/tmp/
```

### 2. Auf dem Server installieren

```bash
ssh root@168.119.232.12

install -o root -g root -m 755 /tmp/ifc-geobim-deploy     /usr/local/bin/ifc-geobim-deploy
install -o root -g root -m 755 /tmp/ifc-geobim-deploy-ssh /usr/local/bin/ifc-geobim-deploy-ssh
rm /tmp/ifc-geobim-deploy /tmp/ifc-geobim-deploy-ssh

# Testlauf als root (nur lesen)
/usr/local/bin/ifc-geobim-deploy status
```

`status` muss Branch `sync/upstream-2026-12` und den Commit zeigen. Meldet es
`node: command not found` o. ä.: `which node corepack` als root prüfen und den
Pfad oben im Skript bei `PATH` ergänzen.

### 3. Deploy-User und sudo-Regel

Gibt es den User `deploy` schon (von geobim.app), wird er mitbenutzt:

```bash
id deploy || adduser --disabled-password --gecos "" deploy

cat > /etc/sudoers.d/ifc-geobim-deploy <<'EOF'
deploy ALL=(root) NOPASSWD: /usr/local/bin/ifc-geobim-deploy status, /usr/local/bin/ifc-geobim-deploy deploy, /usr/local/bin/ifc-geobim-deploy rollback
EOF
chmod 440 /etc/sudoers.d/ifc-geobim-deploy
visudo -c
```

sudo erlaubt genau diese drei Aufrufe, nichts sonst.

### 4. Schlüssel eintragen

Eine Zeile an `~deploy/.ssh/authorized_keys` anhängen:

```bash
install -d -o deploy -g deploy -m 700 ~deploy/.ssh
touch ~deploy/.ssh/authorized_keys
chown deploy:deploy ~deploy/.ssh/authorized_keys
chmod 600 ~deploy/.ssh/authorized_keys

echo 'restrict,command="/usr/local/bin/ifc-geobim-deploy-ssh" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIC0AkGNPzU2yNuD3sSM1qF1NMvgmJbYE111USviWkgLC claude ifc.geobim.app deploy (christof-pc)' >> ~deploy/.ssh/authorized_keys
```

Falls `/etc/ssh/sshd_config` (oder `sshd_config.d/`) `AllowUsers` setzt,
muss `deploy` darin stehen.

### 5. Ion-Token auf dem Server

```bash
nano /var/www/ifclite-fork/apps/viewer/.env.local   # VITE_CESIUM_ION_TOKEN=eyJ...
```

### 6. Test vom PC

```powershell
ssh ifc-deploy status      # Statuszeilen, KEIN Shell-Prompt
ssh ifc-deploy whoami      # muss "Erlaubt: status | deploy | rollback" melden
ssh ifc-deploy deploy      # erster echter Deploy
```

## Branch wechseln (z. B. nach einem Upstream-Sync)

Der Deploy zieht nur per `--ff-only` den Branch aus `BRANCH` im Skript. Ein neu
aufgesetzter Branch ist kein Fast-Forward des alten, darum einmalig von Hand:

```powershell
# vom PC: Skript mit neuem BRANCH hochladen
cd C:\Users\christof\Documents\git\ifc-geobim-sync\deploy\hetzner
scp ifc-geobim-deploy root@168.119.232.12:/tmp/
```

```bash
# auf dem Server als root
install -o root -g root -m 755 /tmp/ifc-geobim-deploy /usr/local/bin/ifc-geobim-deploy && rm /tmp/ifc-geobim-deploy
cd /var/www/ifclite-fork
git checkout -- 'packages/wasm/pkg*/*.d.ts'   # nur generierte Dateien
git status --short                            # muss jetzt leer sein, sonst erst ansehen
git fetch origin sync/upstream-2026-12
git checkout -B sync/upstream-2026-12 origin/sync/upstream-2026-12
/usr/local/bin/ifc-geobim-deploy status       # Branch sync/upstream-2026-12
```

Danach vom PC `ssh ifc-deploy deploy`. Der erste Build dauert länger
(`pnpm install` und WASM komplett neu). `.env.local`, `dist` und `dist.prev`
bleiben beim Wechsel liegen; `rollback` bringt bei Bedarf den alten Stand zurück.
Zurück auf den alten Branch geht genauso, mit `feat/cesium-ion-export`.

## Review-Links für Kunden (einmalig)

Wie bei geoBIM.app: Der Owner erstellt im Viewer unter **Datei → Review link**
einen Link `https://ifc.geobim.app/s/<token>`. Der Kunde öffnet ihn ohne
Konto, gibt einmal seinen Namen ein und setzt Kommentar-Pins. Beide Seiten
sehen neue Kommentare live.

- **Links und IFC-Dateien:** PHP in `deploy/hetzner/api/` (liegt im Checkout
  und wird mit jedem `deploy` aktuell), Daten in `/var/lib/ifc-geobim/`, also
  außerhalb von `dist`.
- **Kommentare:** Firestore im Firebase-Projekt `publictwin-ad6c7` unter
  `ifc_share_comments/<token>/comments`, getrennt von geoBIM.app.

Einrichtung als root:

```bash
# 1. Datenordner (Apache-User schreibt)
install -d -o www-data -g www-data -m 750 /var/lib/ifc-geobim

# 2. Owner-Allowlist (Firebase-Login von geoBIM.app), nicht im Repo
install -d -m 755 /etc/ifc-geobim
echo 'deine@mail.adresse' > /etc/ifc-geobim/owner-emails
chmod 644 /etc/ifc-geobim/owner-emails

# 3. Apache: Inhalt von deploy/hetzner/apache-ifc-review.conf in den
#    <VirtualHost *:443> von ifc.geobim.app einfügen
a2enmod rewrite headers
php -v                       # PHP muss für Apache aktiv sein (wie bei geobim.app)
apachectl configtest && systemctl reload apache2

# 4. Firebase-Web-Config für den Build (gleiche Werte wie geobim/config.js)
nano /var/www/ifclite-fork/apps/viewer/.env.local
#   VITE_FIREBASE_API_KEY=…
#   VITE_FIREBASE_APP_ID=1:151464184627:web:…
```

Danach `ssh ifc-deploy deploy`. `ssh ifc-deploy status` zeigt in der Zeile
`Review:`, ob die Firebase-Werte gesetzt sind.

In der Firebase-Konsole (Projekt `publictwin-ad6c7`):

- **Authentication → Settings → Authorized domains:** `ifc.geobim.app` eintragen.
- **Firestore → Regeln:** den Block aus `deploy/hetzner/firestore-rules-ifc.txt`
  **ergänzen**, nicht ersetzen.

Prüfen:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://ifc.geobim.app/api/share-get.php?token=AAAAAAAAAAAAAAAAAAAAAA   # 404
curl -s -o /dev/null -w '%{http_code}\n' https://ifc.geobim.app/api/_common.php                                  # 403
curl -s -o /dev/null -w '%{http_code}\n' https://ifc.geobim.app/api/share-list.php                               # 401
```

**Backup:** `/var/lib/ifc-geobim` (Links und IFC-Dateien). Die Kommentare liegen
in Firestore.

**Link sperren:** im Dialog auf den Papierkorb klicken. `share-get` antwortet
dann mit 410, die IFC-Datei wird nicht mehr ausgeliefert, und Firestore nimmt
keine Kommentare mehr an.

## Typische Fehler

| Meldung | Ursache |
|---|---|
| `Permission denied (publickey)` | Zeile fehlt/kaputt in `~deploy/.ssh/authorized_keys`, Rechte, `AllowUsers` |
| `sudo: a password is required` | sudoers-Datei fehlt oder Aufruf weicht ab (`visudo -c`) |
| `Not possible to fast-forward` | Branch wurde neu geschrieben (Rebase) oder auf dem Server liegt ein lokaler Commit — einmalig als root `git -C /var/www/ifclite-fork reset --hard origin/sync/upstream-2026-12`, nachdem geprüft ist, dass dort nichts Eigenes liegt |
| `Lokale Änderungen … Abbruch` | jemand hat im Checkout Dateien geändert — erst ansehen, nicht überschreiben |
| `dubious ownership` | Checkout gehört nicht root — Skript läuft als root, `git config --global --add safe.directory /var/www/ifclite-fork` |

## Sperren

Zeile in `~deploy/.ssh/authorized_keys` löschen → Schlüssel sofort wirkungslos.
