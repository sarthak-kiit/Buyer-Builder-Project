import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CfnOutput, CustomResource, Duration, RemovalPolicy, SecretValue, Stack, aws_amplify as amplify, aws_budgets as budgets, aws_cloudwatch as cw, aws_cloudwatch_actions as cwActions, aws_cognito as cognito, aws_dynamodb as dynamodb,
  aws_ec2 as ec2, aws_events as events, aws_events_targets as targets, aws_iam as iam, aws_lambda as lambda, aws_lambda_event_sources as sources, aws_location as location, aws_logs as logs, aws_rds as rds, aws_s3 as s3, aws_sns as sns,
  aws_sns_subscriptions as subs, aws_sqs as sqs, custom_resources as cr, type StackProps,
} from "aws-cdk-lib";
import { CfnStage, CorsHttpMethod, HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { Construct } from "constructs";
import { ROUTES, type FunctionName, type RouteDef } from "@homefinder/core";

export interface HomefinderProps extends StackProps {
  /** Folder with one built Lambda in each subfolder. */
  dist: string;
  /** Must be verified in SES before the first deploy. Login codes and alerts come from here. */
  senderEmail: string;
  /** Gets the alarms and the bill alert. */
  ownerEmail: string;
  monthlyBudgetUsd: number;
  /** Turns the AI helper on. Without it the text parser answers. */
  bedrockModelId?: string;
  /** Turns the website on: the GitHub address, a branch, and the name of a secret that holds a GitHub token. */
  website?: { repository: string; branch: string; tokenSecretName: string };
}

const DB_NAME = "homefinder";
const APP_USER = "homefinder_app";
const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../apps/api/migrations");
/** Changes when a migration is added, which makes CloudFormation run the migrations again. */
const migrationsHash = () => { const h = createHash("sha256"); for (const f of readdirSync(MIGRATIONS).sort()) h.update(f).update(readFileSync(path.join(MIGRATIONS, f))); return h.digest("hex").slice(0, 16); };

export class HomefinderStack extends Stack {
  constructor(scope: Construct, id: string, props: HomefinderProps) {
    super(scope, id, props);

    // ------------------------------------------------------------ network: no way in or out except to S3 and DynamoDB, so no NAT gateway to pay for
    const vpc = new ec2.Vpc(this, "Network", { maxAzs: 2, natGateways: 0, subnetConfiguration: [{ name: "private", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }] });
    vpc.addGatewayEndpoint("S3Endpoint", { service: ec2.GatewayVpcEndpointAwsService.S3 });
    vpc.addGatewayEndpoint("DynamoEndpoint", { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB });
    const functionGroup = new ec2.SecurityGroup(this, "FunctionGroup", { vpc, description: "Functions that use the database" });

    // ------------------------------------------------------------ data
    const db = new rds.DatabaseInstance(this, "Database", {
      vpc, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO), allocatedStorage: 20, storageType: rds.StorageType.GP3,
      databaseName: DB_NAME, credentials: rds.Credentials.fromGeneratedSecret("homefinder_owner"), iamAuthentication: true, storageEncrypted: true, publiclyAccessible: false,
      parameters: { "rds.force_ssl": "1" }, backupRetention: Duration.days(1), autoMinorVersionUpgrade: true, removalPolicy: RemovalPolicy.SNAPSHOT,
    });
    db.connections.allowDefaultPortFrom(functionGroup, "Functions in this network");

    const table = new dynamodb.TableV2(this, "Table", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING }, sortKey: { name: "sk", type: dynamodb.AttributeType.STRING }, timeToLiveAttribute: "ttl", removalPolicy: RemovalPolicy.DESTROY,
      globalSecondaryIndexes: [{ indexName: "bySk", partitionKey: { name: "sk", type: dynamodb.AttributeType.STRING }, sortKey: { name: "pk", type: dynamodb.AttributeType.STRING }, projectionType: dynamodb.ProjectionType.KEYS_ONLY }],
    });

    const bucket = new s3.Bucket(this, "Files", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, encryption: s3.BucketEncryption.S3_MANAGED, enforceSSL: true, objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED, removalPolicy: RemovalPolicy.DESTROY, autoDeleteObjects: true,
      // An upload also needs a signed form from the API, so any website may be named here.
      cors: [{ allowedMethods: [s3.HttpMethods.POST, s3.HttpMethods.GET], allowedOrigins: ["*"], allowedHeaders: ["*"], maxAge: 3600 }],
    });

    // ------------------------------------------------------------ login
    const senderArn = this.formatArn({ service: "ses", resource: "identity", resourceName: props.senderEmail });
    const users = new cognito.UserPool(this, "Users", {
      featurePlan: cognito.FeaturePlan.ESSENTIALS, signInAliases: { email: true }, selfSignUpEnabled: false, signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
      email: cognito.UserPoolEmail.withSES({ fromEmail: props.senderEmail, fromName: "Home Finder" }), removalPolicy: RemovalPolicy.DESTROY,
    });
    const client = users.addClient("Website", { authFlows: { user: true }, disableOAuth: true, idTokenValidity: Duration.hours(12), accessTokenValidity: Duration.hours(1), refreshTokenValidity: Duration.days(1), preventUserExistenceErrors: false });
    for (const groupName of ["buyer", "builder", "admin"]) new cognito.CfnUserPoolGroup(this, `Group-${groupName}`, { userPoolId: users.userPoolId, groupName });

    // ------------------------------------------------------------ functions
    const alarms = new sns.Topic(this, "Alarms", { enforceSSL: true });
    alarms.addSubscription(new subs.EmailSubscription(props.ownerEmail));
    const alert = (name: string, metric: cw.Metric, what: string) => new cw.Alarm(this, `Alarm-${name}`, { metric, threshold: 1, evaluationPeriods: 1, treatMissingData: cw.TreatMissingData.NOT_BREACHING, alarmDescription: what }).addAlarmAction(new cwActions.SnsAction(alarms));

    const make = (name: string, o: { inVpc?: boolean; environment?: Record<string, string>; timeout?: number; memory?: number } = {}) => {
      const fn = new lambda.Function(this, `Fn-${name}`, {
        runtime: lambda.Runtime.NODEJS_24_X, architecture: lambda.Architecture.ARM_64, handler: "index.handler", code: lambda.Code.fromAsset(path.join(props.dist, name)),
        memorySize: o.memory ?? 512, timeout: Duration.seconds(o.timeout ?? 25), logGroup: new logs.LogGroup(this, `Log-${name}`, { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
        environment: { NODE_OPTIONS: "--enable-source-maps", ...(o.inVpc ? { NODE_EXTRA_CA_CERTS: "/var/runtime/ca-cert.pem" } : {}), ...o.environment }, // That file holds the certificates of RDS.
        ...(o.inVpc ? { vpc, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED }, securityGroups: [functionGroup] } : {}),
      });
      alert(name, fn.metricErrors({ period: Duration.minutes(5) }), `The function "${name}" crashed`);
      return fn;
    };
    const dbEnv = { DB_HOST: db.dbInstanceEndpointAddress, DB_NAME, DB_USER: APP_USER };
    const dataEnv = { ...dbEnv, TABLE_NAME: table.tableName, BUCKET_NAME: bucket.bucketName };
    const withDatabase = (name: string, timeout?: number) => {
      const fn = make(name, { inVpc: true, environment: dataEnv, timeout });
      db.grantConnect(fn, APP_USER);
      return fn;
    };
    const listings = withDatabase("listings");
    const search = withDatabase("search");
    const deals = withDatabase("deals");
    const visits = withDatabase("visits");
    const reservations = withDatabase("reservations");
    const admin = withDatabase("admin");
    const outbox = withDatabase("outbox", 60);
    for (const fn of [listings, search]) table.grantReadWriteData(fn);
    for (const fn of [admin, outbox]) table.grantReadData(fn);
    bucket.grantReadWrite(listings);
    bucket.grantDelete(listings);
    for (const fn of [search, admin]) bucket.grantRead(fn);

    const auth = make("auth", { environment: { USER_POOL_ID: users.userPoolId, USER_POOL_CLIENT_ID: client.userPoolClientId } });
    users.grant(auth, "cognito-idp:AdminInitiateAuth", "cognito-idp:AdminRespondToAuthChallenge", "cognito-idp:AdminCreateUser", "cognito-idp:AdminAddUserToGroup");
    const assistant = make("assistant", { environment: { LISTINGS_FUNCTION: listings.functionName, ...(props.bedrockModelId ? { BEDROCK_MODEL_ID: props.bedrockModelId } : {}) } });
    listings.grantInvoke(assistant);
    if (props.bedrockModelId) {
      // A model can be named directly or through a cross-region profile, which sends the call to the same model in another region.
      const model = props.bedrockModelId.replace(/^(global|apac|us|eu)\./, "");
      assistant.addToRolePolicy(new iam.PolicyStatement({ actions: ["bedrock:InvokeModel"], resources: [`arn:${this.partition}:bedrock:*::foundation-model/${model}`, this.formatArn({ service: "bedrock", resource: "inference-profile", resourceName: props.bedrockModelId })] }));
    }

    // ------------------------------------------------------------ database setup on each deploy
    const migrate = make("migrate", { inVpc: true, environment: dbEnv, timeout: 120 });
    const deploy = make("deploy", { environment: { DB_SECRET_ARN: db.secret!.secretArn, MIGRATE_FUNCTION: migrate.functionName }, timeout: 180 });
    db.secret!.grantRead(deploy);
    migrate.grantInvoke(deploy);
    const setup = new CustomResource(this, "DatabaseSetup", { serviceToken: new cr.Provider(this, "DatabaseSetupProvider", { onEventHandler: deploy }).serviceToken, properties: { migrations: migrationsHash() } });
    setup.node.addDependency(db, migrate);

    // ------------------------------------------------------------ one gate for every request
    const api = new HttpApi(this, "Api", { apiName: "homefinder", createDefaultStage: true, corsPreflight: { allowMethods: [CorsHttpMethod.GET], allowOrigins: ["https://no-direct-browser-calls.invalid"] } });
    const authorizer = new HttpJwtAuthorizer("Login", users.userPoolProviderUrl, { jwtAudience: [client.userPoolClientId] });
    const serves: Record<FunctionName, lambda.Function> = { auth, listings, search, deals, visits, reservations, admin, assistant };
    const integrations = Object.fromEntries(Object.entries(serves).map(([name, fn]) => [name, new HttpLambdaIntegration(`Call-${name}`, fn)])) as Record<FunctionName, HttpLambdaIntegration>;
    for (const r of Object.values(ROUTES) as RouteDef[]) api.addRoutes({ path: r.path, methods: [HttpMethod[r.method]], integration: integrations[r.fn], ...(r.auth === "public" ? {} : { authorizer }) });
    const stage = api.defaultStage!.node.defaultChild as CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 25, throttlingBurstLimit: 50 };
    // Codes cost money and Bedrock too, so these get a much lower limit.
    stage.routeSettings = Object.fromEntries([ROUTES.authStart, ROUTES.authVerify, ROUTES.ask].map((r) => [`${r.method} ${r.path}`, { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 10 }]));
    for (const c of api.node.findAll()) if ((c as { cfnResourceType?: string }).cfnResourceType === "AWS::ApiGatewayV2::Route") stage.addDependency(c as CfnStage);
    const access = new logs.LogGroup(this, "ApiLog", { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
    stage.accessLogSettings = { destinationArn: access.logGroupArn, format: JSON.stringify({ at: "$context.requestTime", route: "$context.routeKey", status: "$context.status", ms: "$context.responseLatency", id: "$context.requestId", error: "$context.authorizer.error" }) };

    // ------------------------------------------------------------ events and email
    const bus = new events.EventBus(this, "Bus");
    bus.archive("Archive", { eventPattern: { source: ["homefinder"], detailType: events.Match.anythingBut("email.send") as never }, retention: Duration.days(30) });
    const relay = make("relay", { environment: { OUTBOX_FUNCTION: outbox.functionName, BUS_NAME: bus.eventBusName }, timeout: 55, memory: 256 });
    outbox.grantInvoke(relay);
    bus.grantPutEventsTo(relay);
    new events.Rule(this, "EveryMinute", { schedule: events.Schedule.rate(Duration.minutes(1)), targets: [new targets.LambdaFunction(relay, { retryAttempts: 0 })] }).node.addDependency(setup);

    const dead = new sqs.Queue(this, "DeadMail", { enforceSSL: true, retentionPeriod: Duration.days(14) });
    const mail = new sqs.Queue(this, "Mail", { enforceSSL: true, visibilityTimeout: Duration.seconds(180), deadLetterQueue: { queue: dead, maxReceiveCount: 5 } });
    new events.Rule(this, "ToMail", { eventBus: bus, eventPattern: { source: ["homefinder"], detailType: ["email.send"] }, targets: [new targets.SqsQueue(mail, { deadLetterQueue: dead })] });
    alert("dead-mail", dead.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }), "An email could not be sent after five tries");
    const mailer = make("mailer", { environment: { TABLE_NAME: table.tableName, SENDER_EMAIL: props.senderEmail }, timeout: 30, memory: 256 });
    mailer.addEventSource(new sources.SqsEventSource(mail, { batchSize: 10, reportBatchItemFailures: true, maxConcurrency: 2 }));
    table.grant(mailer, "dynamodb:PutItem", "dynamodb:DeleteItem");
    mailer.addToRolePolicy(new iam.PolicyStatement({ actions: ["ses:SendEmail"], resources: [senderArn, this.formatArn({ service: "ses", resource: "configuration-set", resourceName: "*" })], conditions: { StringEquals: { "ses:FromAddress": props.senderEmail } } }));

    // ------------------------------------------------------------ map, bill alert, website
    const mapKey = new location.CfnAPIKey(this, "MapKey", { keyName: `${this.stackName}-map`, noExpiry: true, forceDelete: true, restrictions: { allowActions: ["geo-maps:GetTile"], allowResources: [`arn:${this.partition}:geo-maps:${this.region}::provider/default`] } });
    new budgets.CfnBudget(this, "Budget", {
      budget: { budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: props.monthlyBudgetUsd, unit: "USD" } },
      notificationsWithSubscribers: [["ACTUAL", 50], ["ACTUAL", 100], ["FORECASTED", 100]].map(([notificationType, threshold]) => ({ notification: { notificationType: String(notificationType), comparisonOperator: "GREATER_THAN", threshold: Number(threshold), thresholdType: "PERCENTAGE" }, subscribers: [{ subscriptionType: "EMAIL", address: props.ownerEmail }] })),
    });
    if (props.website) {
      const { repository, branch, tokenSecretName } = props.website;
      const site = new amplify.CfnApp(this, "Site", {
        name: "homefinder", platform: "WEB_COMPUTE", repository, accessToken: SecretValue.secretsManager(tokenSecretName).unsafeUnwrap(), // Becomes a reference that CloudFormation reads. The token is not in the template.
        environmentVariables: [{ name: "AMPLIFY_MONOREPO_APP_ROOT", value: "apps/web" }, { name: "API_URL", value: api.apiEndpoint }],
        buildSpec: JSON.stringify({ version: 1, applications: [{ appRoot: "apps/web", frontend: {
          // Amplify gives these settings to the build only, so the build writes them down for the running website.
          phases: { preBuild: { commands: ["nvm use 22 || nvm install 22", "cd ../.. && npm ci && cd apps/web"] }, build: { commands: ["env | grep -E '^(API_URL|SITE_URL|NEXT_PUBLIC_MAP_STYLE)=' >> .env.production", "npm run build"] } },
          artifacts: { baseDirectory: ".next", files: ["**/*"] }, cache: { paths: ["../../node_modules/**/*", ".next/cache/**/*"] },
        } }] }),
      });
      const siteUrl = `https://${branch.replace(/[^a-zA-Z0-9-]/g, "-")}.${site.attrDefaultDomain}`;
      new amplify.CfnBranch(this, "SiteBranch", { appId: site.attrAppId, branchName: branch, stage: "PRODUCTION", framework: "Next.js - SSR", enableAutoBuild: true, environmentVariables: [{ name: "SITE_URL", value: siteUrl }] });
      new CfnOutput(this, "SiteUrl", { value: siteUrl });
    }
    new CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });
    new CfnOutput(this, "UserPoolId", { value: users.userPoolId });
    new CfnOutput(this, "MapKeyName", { value: mapKey.keyName });
    new CfnOutput(this, "DeadMailQueue", { value: dead.queueUrl });
  }
}
