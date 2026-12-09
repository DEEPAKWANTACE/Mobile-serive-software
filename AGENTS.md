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

## UI interactions (micro-interactions)

Every new or changed screen should follow these. Keep interactions **subtle, smooth and purposeful**: short transitions (150–200 ms), clean icons (`lucide-react`), and a clear state for every control.

- **Buttons** (`components/ui/Button`): visible hover and a small press effect; a `loading` spinner while saving, and disabled while busy (never a double submit). Icon + label for main actions (Add, Save, Next →, ← Back, Download, Print). Destructive actions use the `danger` variant (red) and always ask first through `ConfirmDialog`, never `window.confirm`.
- **States**: every action ends in a clear result: a success toast ("Saved", "Part added"), or an error toast or inline field error in plain words. Show loading ("Loading…", spinner or skeleton) and a friendly empty state ("No parts yet") instead of a blank area.
- **Choices**: a toggle switch for on/off settings, a checkbox for multi-select (with select-all and the `BulkBar` for bulk actions), radio buttons for one-of-few, segmented tabs for switching views (e.g. Show / Add / Edit), a dropdown or the type-to-search `Combobox` for long lists, and a − 1 + stepper for small quantities.
- **Feedback on data**: badges for status and stock (`StatusBadge`, `StockBadge`), progress bars or rings for completion, and counters next to list items (e.g. "81 models (30 parts)").
- **Inputs**: a clear focus ring on the focused field, hints under the field, and errors shown right at the field.
- **Overlays**: a `Modal` for forms, a `ConfirmDialog` for anything destructive, tooltips (`title`) for icon-only buttons, and an accordion or "Read more" for long text.
- **Lists**: clicking a selected item again deselects it; selections and filters reset predictably; bulk actions report how many worked and why any failed.
- Prefer the existing components in `apps/web/src/components/ui` over new one-off styles.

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
