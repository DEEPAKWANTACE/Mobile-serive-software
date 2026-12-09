# Diagrams

Pictures that explain the app in plain words, for sharing with the client.

| Image | What it shows |
| :-- | :-- |
| `how-things-connect.png` | How brands, models, parts, problems and job sheets are connected |
| `flow-1-job.png` | Job flow from the counter to delivery, with every side path |
| `flow-2-purchase.png` | Purchase orders and restock: supplier → Central Store → branch |
| `flow-3-stock.png` | Spare parts and stock inside a branch |
| `flow-4-money.png` | Payments, expenses, Day Book and day closing |

The sources are in `src/` (HTML + `flows.css`). To rebuild the flow images (needs Chrome and Pillow):

```
python src/render.py . 1-job 2-purchase 3-stock 4-money
```
