# Build plan

The source is `mermaid-diagram.png`. This file says what is built, how the pieces fit together, and where the build differs from the picture. The reasons for the differences are in `DESIGN-REVIEW.md`.

## Scope

| Part of the picture | In this build |
| --- | --- |
| Level 1: login, add a flat, photos, search, map | Yes |
| Level 2: match score, group deals, email alerts | Yes |
| Level 3: AI helper | Yes. Uses Amazon Bedrock when switched on, and a local text parser otherwise |
| Level 3: demand charts | Yes, as an admin page fed by PostgreSQL instead of Athena and Quick Sight |
| Level 3: Textract and Rekognition | Not built |
| Part 6: add-ons for later | Not built |

Everything runs on one computer without an AWS account. The AWS stack is written as code, ready to deploy.

## Structure

```
packages/core   Business rules with no database or AWS: price, score, EMI, trust, form checks, API contract
apps/api        Lambda code, SQL migrations, and a local server that runs the same Lambda code
apps/web        Next.js website
infra           AWS stack (CDK)
docs            Plan, design review, deployment guide
```

`packages/core/src/api.ts` is the contract. It lists every route, who may call it, and what it returns. The API, the website and the AWS stack all read that one list.

## How a request travels

```
Browser -> Amplify (Next.js) -> API Gateway -> Lambda in the private network -> PostgreSQL, DynamoDB, S3
```

The browser never holds the login token. The website keeps it in an http-only cookie and adds it when it calls the API.

## How an email is sent

```
change + event row, saved together
  -> every minute: relay -> EventBridge -> SQS -> mailer -> SES
                                            \-> failed messages are kept in a dead-letter queue
```

The event row is saved in the same database transaction as the change, so a crash cannot lose it.

## Local and AWS versions

| Need | On your computer | In AWS |
| --- | --- | --- |
| Database | PGlite (PostgreSQL inside Node.js) | RDS PostgreSQL |
| Saved flats and views | A JSON file | DynamoDB |
| Photos and plans | A folder | S3 with private links |
| Login | Code shown in a local mailbox | Cognito email code |
| Email | Local mailbox page | SES |
| Map | OpenStreetMap | Amazon Location Service |
| AI helper | Text parser | Bedrock |

## Life of a flat

```
draft -> waiting for admin -> live -> reserved -> handed over
            |                  ^         |
            v                  |         v
         rejected           cancelled or expired after 48 hours
```

Each submitted form is a locked version. Editing a live flat makes a new version, and buyers keep seeing the approved one until the admin accepts the change. A reservation points at one exact version, and the handover is checked against it.

## Match score

The weights are those in the picture: budget 35, location 25, materials and amenities 20, builder trust 10, move-in date 10.

- The wrong BHK is left out, not scored lower.
- A flat more than 10% over budget is left out.
- Budget means the lower of what the buyer typed and what their loan allows.
- Cost means the all-in cost: price, GST, stamp duty and registration, at the best price this buyer can get.

## Build order

1. Contract, database schema, business rules
2. In parallel: listings and admin API, transactions API, buyer pages, builder and admin pages, AWS stack, design review
3. Join the parts, run every test, walk through the whole journey in a real browser
4. Security review of the finished code
