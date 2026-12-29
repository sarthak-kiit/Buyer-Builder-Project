# Home Finder Bhubaneswar

A practice project for learning AWS. Builders fill in one standard flat form, an admin checks it, and buyers see each flat with its full cost and a match score. The builders and flats are made up, and no money is paid.

The idea is in `mermaid-diagram.png`.

## Run it on your computer

You need Node.js 22 or newer. You do not need an AWS account.

```
npm ci
npm run dev
```

- Website: http://localhost:3000
- Mailbox with every email the app sends: http://127.0.0.1:4000/_dev/mailbox

The first start adds sample builders and flats. To log in, type any email address and read the code in the mailbox. These accounts have data already:

| Who | Email |
| --- | --- |
| Admin | admin@homefinder.test |
| Builder | builder.kalinga@homefinder.test (choose "Builder") |

To start over, stop the app and delete `apps/api/.data`.

## Check it

| Command | What it does |
| --- | --- |
| `npm test` | Tests the rules, the API (including two buyers at the same moment, on real PostgreSQL) and the AWS stack |
| `npm run typecheck` | Checks the types everywhere |
| `npm run journey` | Sends the whole story through a running app |
| `npm run browser` | Clicks through a running app in Chrome and saves pictures in `e2e-shots/` |

## Read more

- `docs/PLAN.md`: what is built and how it fits together
- `docs/DESIGN-REVIEW.md`: where the build differs from the picture, and what is still weak
- `docs/DEPLOY.md`: how to put it on AWS, and how to remove it
