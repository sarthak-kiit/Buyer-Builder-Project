import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { ROUTES, type RouteDef } from "@homefinder/core";
import { HomefinderStack, type HomefinderProps } from "../lib/homefinder-stack";

const dist = mkdtempSync(path.join(tmpdir(), "homefinder-dist-"));
for (const f of ["listings", "search", "deals", "visits", "reservations", "admin", "auth", "assistant", "outbox", "relay", "mailer", "migrate", "deploy"]) { mkdirSync(path.join(dist, f)); writeFileSync(path.join(dist, f, "index.js"), "exports.handler = async () => {}"); }
const make = (more: Partial<HomefinderProps> = {}) => Template.fromStack(new HomefinderStack(new App(), "Test", { env: { account: "111111111111", region: "ap-south-1" }, dist, senderEmail: "sender@example.com", ownerEmail: "owner@example.com", monthlyBudgetUsd: 20, ...more }));
const t = make();
const all = (type: string) => Object.entries(t.findResources(type)).map(([id, r]) => ({ id, p: r.Properties as Record<string, any> }));
const functionId = (name: string) => all("AWS::Lambda::Function").find((f) => f.id.startsWith(`Fn${name}`))!.id;

describe("requests", () => {
  it("has exactly the routes of the contract, with a login on every one that is not public", () => {
    const got = all("AWS::ApiGatewayV2::Route").map((r) => `${r.p.RouteKey} ${r.p.AuthorizationType === "JWT" ? "login" : "public"}`).sort();
    expect(got).toEqual((Object.values(ROUTES) as RouteDef[]).map((r) => `${r.method} ${r.path} ${r.auth === "public" ? "public" : "login"}`).sort());
  });
  it("limits login codes and AI questions more than other requests", () => {
    t.hasResourceProperties("AWS::ApiGatewayV2::Stage", { DefaultRouteSettings: { ThrottlingRateLimit: 25 }, RouteSettings: { "POST /auth/start": { ThrottlingRateLimit: 2 }, "POST /assistant": { ThrottlingRateLimit: 2 } } });
  });
});

describe("safety", () => {
  it("keeps the database private, encrypted and TLS only", () => {
    t.hasResourceProperties("AWS::RDS::DBInstance", { PubliclyAccessible: false, StorageEncrypted: true, EnableIAMDatabaseAuthentication: true });
    t.hasResourceProperties("AWS::RDS::DBParameterGroup", { Parameters: { "rds.force_ssl": "1" } });
    const open = [...all("AWS::EC2::SecurityGroup").flatMap((g) => g.p.SecurityGroupIngress ?? []), ...all("AWS::EC2::SecurityGroupIngress").map((g) => g.p)];
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ FromPort: expect.anything(), SourceSecurityGroupId: expect.anything() });
    expect(open[0].CidrIp).toBeUndefined();
  });
  it("has no internet gateway, NAT gateway or paid endpoint in the network", () => {
    t.resourceCountIs("AWS::EC2::InternetGateway", 0);
    t.resourceCountIs("AWS::EC2::NatGateway", 0);
    expect(all("AWS::EC2::VPCEndpoint").map((e) => e.p.VpcEndpointType)).toEqual(["Gateway", "Gateway"]);
  });
  it("keeps files private", () => t.hasResourceProperties("AWS::S3::Bucket", { PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } }));
  it("lets only the deploy function read the database password, and nobody use a bare star permission", () => {
    const readers: string[] = [];
    for (const p of all("AWS::IAM::Policy")) for (const s of p.p.PolicyDocument.Statement) {
      const actions = [s.Action].flat() as string[];
      expect(actions, p.id).not.toContain("*");
      if (actions.some((a) => a.startsWith("secretsmanager:"))) readers.push(p.id);
    }
    expect(readers).toHaveLength(1);
    expect(readers[0]).toMatch(/^Fndeploy/);
  });
  it("nobody can sign up in Cognito around our API", () => t.hasResourceProperties("AWS::Cognito::UserPool", { AdminCreateUserConfig: { AllowAdminCreateUserOnly: true }, UserPoolTier: "ESSENTIALS", Policies: { SignInPolicy: { AllowedFirstAuthFactors: ["PASSWORD", "EMAIL_OTP"] } }, EmailConfiguration: { EmailSendingAccount: "DEVELOPER" } }));
});

describe("emails and alerts", () => {
  it("keeps failed emails, and sends an alarm about them", () => {
    t.hasResourceProperties("AWS::SQS::Queue", { RedrivePolicy: { maxReceiveCount: 5 } });
    t.hasResourceProperties("AWS::CloudWatch::Alarm", { AlarmDescription: Match.stringLikeRegexp("five tries") });
    t.hasResourceProperties("AWS::Lambda::EventSourceMapping", { FunctionResponseTypes: ["ReportBatchItemFailures"] });
  });
  it("keeps email addresses out of the event archive", () => t.hasResourceProperties("AWS::Events::Archive", { EventPattern: { "detail-type": [{ "anything-but": ["email.send"] }] } }));
  it("has a bill alert and an alarm for every function", () => {
    t.hasResourceProperties("AWS::Budgets::Budget", { Budget: { BudgetLimit: { Amount: 20, Unit: "USD" } } });
    t.resourceCountIs("AWS::CloudWatch::Alarm", 14);
  });
});

it("turns Bedrock and the website on only when asked", () => {
  t.resourceCountIs("AWS::Amplify::App", 0);
  expect(JSON.stringify(t.toJSON())).not.toContain("bedrock");
  const full = make({ bedrockModelId: "apac.example.model-v1:0", website: { repository: "https://github.com/a/b", branch: "main", tokenSecretName: "gh" } });
  full.hasResourceProperties("AWS::Amplify::App", { Platform: "WEB_COMPUTE", AccessToken: "{{resolve:secretsmanager:gh:SecretString:::}}" });
  expect(JSON.stringify(full.toJSON())).toContain("foundation-model/example.model-v1:0");
  expect(functionId("assistant")).toBeTruthy();
});
