# Project instructions

## Deployment

- When the user says **"push repo"**, commit and push the current changes, then deploy **only** the main production instance:
  - Domain: `https://mss.wantace.org`
  - Branch: `main`
  - SSH host: `mu`
  - Directory: `/var/www/Mobile-serive-software`
  - PM2 process: `mss-api`
- Do **not** pull, build, restart, reconfigure, or otherwise modify `mss2.wantace.org`, the `mss2` branch, `/var/www/Mobile-serive-software-mss2`, or the `mss2-api` PM2 process when the user only says **"push repo"**.
- Change or deploy the `mss2` instance only when the user explicitly mentions `mss2` and requests that action.

## Git

- Never add a `Co-Authored-By` line or AI attribution to commits or pull requests.

## Tests

- Do not run tests on every prompt. Run them when requested or when a change clearly needs verification.

<!-- vaultline-config:start -->
## Config backups (Vaultline)

Files of this app that are not in git (`.env`, `.env.local`, `.env.bak-*`, keys, `*.local.*` configs) are backed up every day at 00:20 UTC by Vaultline on the VPS (`vaultline config backup`): encrypted with `BACKUP_ENCRYPTION_KEY`, stored in R2 under `<prefix>/_config/<source>/`, and posted to the locked `#config-backups` channel in that VPS's Discord category. Only a changed file set is uploaded (plus a weekly copy). This PC pulls a copy every day at 10:00 IST (task "Vaultline pull config backups", or `npm run pull-config` in the Vaultline repo).

| VPS | Source | Folder on the VPS |
| :-- | :-- | :-- |
| `ssh mu` | `mss` | `/var/www/Mobile-serive-software` |

Files in `mss` on mu (as of 2026-12-03):
- `/var/www/Mobile-serive-software/apps/api/.env`

- **Local copy (newest, decrypted):** `C:/Users/ASUS/Desktop/code/backups/vps-config/<vps>/latest/<source>/` (laid out by the original VPS path). Every version, still encrypted: `.../vps-config/<vps>/archives/<source>/`. Overview: `C:/Users/ASUS/Desktop/code/backups/vps-config/INDEX.md`.
- **Restore on the VPS** (into a new folder; live files are never touched): `cd /root/vaultline && node bin/vaultline.js config restore <source> [--at <stamp>] --output /root/vaultline-restores/config-<source>`
- **What changed since the last backup** (file and key names only, no values): `node bin/vaultline.js config diff <source>`
- New secret files are picked up automatically if git doesn't track them and they match `.env*`, `*.env`, `*.local.*`, `*.pem`/`*.key`, `ecosystem*.config.*`, `config|secrets|credentials.(json|yml|toml|ini)`.
- Never commit these files; never paste their values into issues, chats or AI tools.
<!-- vaultline-config:end -->
