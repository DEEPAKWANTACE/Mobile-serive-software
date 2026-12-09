# Diagrams

Pictures that explain the app in plain words, for sharing with the client.

Each diagram comes as a **PDF** (vector: stays sharp at any zoom, best for sending) and a **PNG** (3× resolution).

| Image | What it shows |
| :-- | :-- |
| `how-things-connect` | How brands, models, parts, problems and job sheets are connected |
| `flow-1-job` | Job flow from the counter to delivery, with every side path |
| `flow-2-purchase` | Purchase orders and restock: supplier → Central Store → branch |
| `flow-3-stock` | Spare parts and stock inside a branch |
| `flow-4-money` | Payments, expenses, Day Book and day closing |

The sources are in `src/` (HTML + `flows.css`). To rebuild every PNG and PDF (needs Chrome and Pillow), from this folder:

```
python src/render.py
```

PDFs are ignored by the repo's `.gitignore`, so add new ones with `git add -f`.
