import { App, Tags } from "aws-cdk-lib";
import { DIST, bundleFunctions } from "../lib/bundle";
import { HomefinderStack } from "../lib/homefinder-stack";

// Settings come from the command line, for example: npx cdk deploy -c senderEmail=you@example.com
// See docs/DEPLOY.md for all of them.
const app = new App();
const get = (name: string) => app.node.tryGetContext(name) as string | undefined;
const need = (name: string) => { const v = get(name); if (!v) throw new Error(`Add -c ${name}=... (see docs/DEPLOY.md)`); return v; };
const senderEmail = need("senderEmail");
const repository = get("repository");

await bundleFunctions();
const stack = new HomefinderStack(app, "Homefinder", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: get("region") ?? "ap-south-1" }, description: "Home finder for Bhubaneswar, a practice project", dist: DIST,
  senderEmail, ownerEmail: get("ownerEmail") ?? senderEmail, monthlyBudgetUsd: Number(get("budget") ?? 20), bedrockModelId: get("bedrockModelId"),
  website: repository ? { repository, branch: get("branch") ?? "main", tokenSecretName: get("githubTokenSecret") ?? "homefinder/github-token" } : undefined,
});
Tags.of(stack).add("project", "homefinder");
