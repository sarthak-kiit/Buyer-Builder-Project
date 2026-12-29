# Put it on AWS

This has not been tried on a real account yet. Expect to fix something small the first time.

**It costs money.** The database runs all day, even when nobody visits. Look up the prices for Mumbai first, and remove everything when you stop practising (last section).

## 1. Prepare

1. Install the [AWS CLI](https://aws.amazon.com/cli/) and log in to your account.
2. Verify the address that will send the emails, then click the link that arrives:

   ```
   aws sesv2 create-email-identity --email-identity you@example.com --region ap-south-1
   ```

   A new SES account can send only to addresses that you verified in the same way. To write to anyone, ask AWS for production access in the SES console.
3. Prepare the account for CDK, once:

   ```
   npm ci
   cd infra
   npx cdk bootstrap aws://YOUR_ACCOUNT_ID/ap-south-1 -c senderEmail=you@example.com
   ```

## 2. Deploy the API

```
npx cdk deploy -c senderEmail=you@example.com -c ownerEmail=you@example.com
```

The database is the slow part. Confirm the email from SNS, or no alarm will reach you. Keep the printed `ApiUrl`, `UserPoolId` and `MapKeyName`.

| Setting | Meaning |
| --- | --- |
| `-c senderEmail=` | Sends codes and alerts. Needed every time |
| `-c ownerEmail=` | Gets alarms and the bill alert. The sender if left out |
| `-c budget=20` | Monthly bill alert in US dollars |
| `-c bedrockModelId=` | Turns on the AI helper. Use a model that your account can open in the Bedrock console and that supports tool use |
| `-c repository=` `-c branch=` | Turns on the website (next step) |

Give the same settings on every deploy. A setting that is left out is turned off.

## 3. Deploy the website

1. Make a GitHub token for the repository, as described in the Amplify guide, and store it:

   ```
   aws secretsmanager create-secret --name homefinder/github-token --secret-string YOUR_TOKEN --region ap-south-1
   ```
2. Deploy again and add `-c repository=https://github.com/OWNER/REPO -c branch=main`.
3. Open the Amplify console and start the first build. The address is printed as `SiteUrl`.

## 4. Make yourself the admin

Log in once on the website, then:

```
aws cognito-idp admin-add-user-to-group --user-pool-id USER_POOL_ID --username you@example.com --group-name admin --region ap-south-1
```

Log out and in again.

## 5. Use Amazon's map (optional)

Without this step the website uses OpenStreetMap, which is fine for a few visitors.

```
aws location describe-key --key-name MAP_KEY_NAME --query Key --output text --region ap-south-1
```

In the Amplify console add the setting `NEXT_PUBLIC_MAP_STYLE` with this value and build again:

```
https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Standard/descriptor?key=THE_KEY
```

Everyone can see this key, so limit it to your website's address in the Location console.

## When something goes wrong

- Each function has its own log in CloudWatch, kept for a month.
- Emails that failed five times wait in the queue printed as `DeadMailQueue`.
- To run the migrations again, deploy after adding a file to `apps/api/migrations`. Never edit a file that has already run.

## Remove everything

```
npx cdk destroy -c senderEmail=you@example.com
```

This deletes the photos, the saved flats and the accounts. AWS keeps one last copy (snapshot) of the database, which costs a little. Delete it in the RDS console. Also delete the GitHub token secret.
