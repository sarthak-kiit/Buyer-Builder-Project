# Design review

Where the build differs from `mermaid-diagram.png`, why, and what is still weak.

## Changes to the picture

| In the picture | In the build | Reason |
| --- | --- | --- |
| Score counts budget from what the buyer types | Uses the lower of that and what their loan allows | A match they cannot pay for is not a match |
| Flat price | Full cost, with GST, stamp duty and registration | Hidden charges are the buyer's main problem in part 1 |
| Warning when a price is far above similar flats | Also when it is far below | A very low price is a common sign of a fake listing |
| Trust falls when a promise was broken | Falls only after the builder accepts or the admin agrees | One angry buyer should not be able to harm a builder |
| Group deal lowers the price | The discount comes off the price frozen on opening day | A builder could raise the price first and then "discount" it |
| Admin approves a flat | Admin approves one exact version | A builder could change the form after approval |
| Lambda sends events straight to EventBridge | Events are saved with the change and sent every minute | A crash between the two steps would lose an email |
| Lambda reaches everything | Functions that use the database have no internet access | It is safer, and needs no NAT gateway, which costs money every hour |
| Athena and Quick Sight | An admin page that reads PostgreSQL | There is too little data to need them |
| CloudFront and WAF in front | Amplify's own CloudFront. No WAF | WAF has a monthly price. Add it before real use |
| KMS | The encryption keys that AWS manages | A key of your own has a monthly price |
| CloudTrail | The free event history of the account | It covers the last 90 days |
| Route 53 | The free Amplify address | Only needed with a domain of your own |
| GitHub Actions publishes | GitHub Actions runs the tests. Amplify publishes the website. The AWS stack is deployed by hand | Publishing the stack needs rights in your AWS account |

## Government charges

These are estimates for sample data. They live in `RATES` in `packages/core/src/pricing.ts`. Checked on 29 December 2026.

| Charge | Rate | Source |
| --- | --- | --- |
| Stamp duty | 5% | [Odisha Ordinance 03 of 2026](https://prsindia.org/files/bills_acts/bills_states/odisha/2026/Ord3of2026OD.pdf), in force from 14 May 2026, and the [bill](https://prsindia.org/files/bills_acts/bills_states/odisha/2026/OD_Stamp_Bill_2026.pdf) that replaces it. One rate for a flat sold by its promoter, in place of 3%, 4% and 5% |
| Stamp duty, woman buyer | 4% | [Secondary sources](https://housing.com/news/stamp-duty-in-odisha-and-property-registration-charges) only. The 2026 bill does not mention it. **Not confirmed** |
| Registration | 2% | [Most secondary sources](https://www.bajajfinserv.in/stamp-duty-and-registration-charges-odisha). At least one says 1%. **Not confirmed** |
| GST, under construction | 5%, or 1% up to ₹45 lakh and 90 sq m | [Secondary sources](https://razorpay.com/learn/gst-on-flat-purchase/), which agree |
| GST, ready flat | None | The same. The flat needs its completion certificate |

Ask a sub-registrar before anyone uses these for a real purchase.

## Security review of the finished code

Found and fixed:

- A verified builder could rename the company and the new name appeared on live flats at once. New details now wait for the admin, and buyers see the old ones until then.
- An approved floor plan could stay hidden when two clocks differed slightly. One clock is now used for both times.
- Very large requests were passed on by the website, and an address with broken characters gave a server error.

Known limits:

- An upload form works for five minutes. A builder who is approved within that time could still replace the file. Keep S3 versions, or wait five minutes before approving.
- One person with ten email addresses can unlock a group deal alone.
- Login codes have one shared limit of about two a second. Someone could use it up and block other logins for a while. WAF can limit each visitor.
- Special offers do not wait for the admin. They must be lower than the approved price and at least half of it.
- The admin sees a project's name, area and RERA number, but not its description, before approving a flat.
- Nobody checks reviews before they appear.
- RERA numbers are not checked against the RERA website.

## Not tried yet

The stack has never been deployed. Its template builds and its tests pass, but Cognito codes, SES, Amplify and Amazon Location need a real account to prove them.
