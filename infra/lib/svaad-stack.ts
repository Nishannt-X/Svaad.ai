/**
 * Svaad.ai on AWS (target architecture).
 *
 *   Browser ──HTTPS/WSS──▶ CloudFront ──▶ ALB ─┬─ /v1/*, /healthz ──▶ ECS Fargate (Bun: REST + realtime WS)
 *                                               └─ everything else ─▶ ECS Fargate (Next.js web app)
 *                                                   │  Bedrock (brain, vision, scribe)
 *                                                   │  DynamoDB (users, recipes, sessions, listings, purchases)
 *                                                   │  S3 (photos, books)      Cognito (auth)
 *                                                   └─▶ SQS ──▶ Lambda (Chromium PDF book) ──▶ S3
 *   CloudWatch: EMF metrics from the service, dashboard, alarms.
 */
import * as cdk from "aws-cdk-lib";
import * as bedrock from "aws-cdk-lib/aws-bedrock";
import * as agentcore from "aws-cdk-lib/aws-bedrockagentcore";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";
import { join } from "node:path";

export interface SvaadStackProps extends cdk.StackProps {
  stage: string;
  /** Allowed browser origins for S3 uploads (the Amplify web app URL). */
  webOrigins: string[];
  turnModel: string;
  guideModel: string;
  guideVisionModel: string;
  guideTimeoutMs: string;
  scribeModel: string;
  visionModel: string;
}

const REPO_ROOT = join(import.meta.dir, "../..");

export class SvaadStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SvaadStackProps) {
    super(scope, id, props);
    const prefix = `svaad-${props.stage}`;
    const removal = props.stage === "prod" ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;

    // ------------------------------------------------------------ data
    const table = (name: string, pk: string, sk?: string) =>
      new dynamodb.TableV2(this, `${name}Table`, {
        tableName: `${prefix}-${name}`,
        partitionKey: { name: pk, type: dynamodb.AttributeType.STRING },
        sortKey: sk ? { name: sk, type: dynamodb.AttributeType.STRING } : undefined,
        billing: dynamodb.Billing.onDemand(),
        pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: props.stage === "prod" },
        removalPolicy: removal,
      });
    const users = table("users", "userId");
    const recipes = table("recipes", "recipeId");
    recipes.addGlobalSecondaryIndex({ indexName: "byOwner", partitionKey: { name: "ownerId", type: dynamodb.AttributeType.STRING }, sortKey: { name: "updatedAt", type: dynamodb.AttributeType.STRING } });
    const sessions = table("sessions", "sessionId");
    sessions.addGlobalSecondaryIndex({ indexName: "byRecipe", partitionKey: { name: "recipeId", type: dynamodb.AttributeType.STRING }, sortKey: { name: "startedAt", type: dynamodb.AttributeType.STRING } });
    const listings = table("listings", "listingId");
    listings.addGlobalSecondaryIndex({ indexName: "byCook", partitionKey: { name: "cookId", type: dynamodb.AttributeType.STRING }, sortKey: { name: "publishedAt", type: dynamodb.AttributeType.STRING } });
    listings.addGlobalSecondaryIndex({ indexName: "byVisibility", partitionKey: { name: "visibility", type: dynamodb.AttributeType.STRING }, sortKey: { name: "publishedAt", type: dynamodb.AttributeType.STRING } });
    const purchases = table("purchases", "buyerId", "listingId");
    purchases.addGlobalSecondaryIndex({ indexName: "byCook", partitionKey: { name: "cookId", type: dynamodb.AttributeType.STRING }, sortKey: { name: "purchasedAt", type: dynamodb.AttributeType.STRING } });
    const tables = [users, recipes, sessions, listings, purchases];

    // ------------------------------------------------------------ cook memory: Amazon Bedrock AgentCore Memory
    // Durable facts about each cook (her household, diet, habits, katori size), one event per fact.
    // Events expire after 365 days (the CloudFormation maximum); the service rewrites a fact
    // that is older than 300 days when it reads it, so a cook's memory does not quietly lapse.
    // A cook deletes a fact from her profile page.
    const cookMemory = new agentcore.CfnMemory(this, "CookMemory", {
      name: `svaad_${props.stage}_cook_memory`.replace(/[^a-zA-Z0-9_]/g, "_"),
      description: "Svaad: durable facts each cook said or showed, kept across sessions",
      eventExpiryDuration: 365,
    });

    const media = new s3.Bucket(this, "Media", {
      bucketName: `${prefix}-media-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      cors: [{ allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET], allowedOrigins: props.webOrigins, allowedHeaders: ["*"], maxAge: 3000 }],
      lifecycleRules: [{ prefix: "tmp/", expiration: cdk.Duration.days(7) }],
      removalPolicy: removal,
      autoDeleteObjects: removal === cdk.RemovalPolicy.DESTROY,
    });

    // ------------------------------------------------------------ auth
    const pool = new cognito.UserPool(this, "Users", {
      userPoolName: `${prefix}-users`,
      selfSignUpEnabled: true,
      signInAliases: { email: true, phone: true },
      autoVerify: { email: true },
      standardAttributes: { fullname: { required: false, mutable: true } },
      passwordPolicy: { minLength: 8, requireSymbols: false, requireUppercase: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: removal,
    });
    const client = pool.addClient("Web", { authFlows: { userSrp: true, userPassword: true }, generateSecret: false, idTokenValidity: cdk.Duration.hours(8) });

    // ------------------------------------------------------------ provider secrets (values set out of band)
    const providerSecret = new secrets.Secret(this, "ProviderKeys", {
      secretName: `${prefix}/providers`,
      description: "Gnani / Sarvam API keys for Svaad speech. Set with: aws secretsmanager put-secret-value",
      secretObjectValue: { GNANI_API_KEY: cdk.SecretValue.unsafePlainText(""), SARVAM_API_KEY: cdk.SecretValue.unsafePlainText("") },
    });

    // ------------------------------------------------------------ book pipeline: SQS -> Lambda (Chromium)
    const dlq = new sqs.Queue(this, "BookDlq", { queueName: `${prefix}-book-dlq`, retentionPeriod: cdk.Duration.days(4) });
    const bookQueue = new sqs.Queue(this, "BookQueue", { queueName: `${prefix}-book`, visibilityTimeout: cdk.Duration.minutes(6), deadLetterQueue: { queue: dlq, maxReceiveCount: 3 } });
    const bookFn = new lambda.DockerImageFunction(this, "BookRenderer", {
      functionName: `${prefix}-book`,
      code: lambda.DockerImageCode.fromImageAsset(REPO_ROOT, { file: "services/realtime/Dockerfile.book", platform: cdk.aws_ecr_assets.Platform.LINUX_AMD64, exclude: ["apps", "**/node_modules", "infra/cdk.out", ".git"] }),
      architecture: lambda.Architecture.X86_64,
      memorySize: 2048,
      timeout: cdk.Duration.minutes(2),
      environment: { STORE: "dynamo", TABLE_PREFIX: prefix, MEDIA_BUCKET: media.bucketName, STAGE: props.stage },
      logGroup: new logs.LogGroup(this, "BookLogs", { logGroupName: `/svaad/${props.stage}/book`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal }),
    });
    bookFn.addEventSource(new SqsEventSource(bookQueue, { batchSize: 1, reportBatchItemFailures: true }));
    for (const t of tables) t.grantReadWriteData(bookFn);
    media.grantReadWrite(bookFn);

    // ------------------------------------------------------------ Amazon Bedrock Guardrails
    // Checks what the cook or learner says, Svaad's live replies, and the title
    // and description of a marketplace listing. Cooking talk ("chop", "beat",
    // "kill the flame") must pass, so violence is filtered at LOW strength.
    // Nutrition is general information only: diagnosis and treatment advice is
    // a denied topic. Contact details are masked in OUTPUT only; a cook saying
    // her own name, number or address to Svaad is fine. Prompt attacks are
    // checked on input only (the output strength must be NONE).
    const guardrail = new bedrock.CfnGuardrail(this, "Guardrail", {
      name: `${prefix}-guardrail`,
      description: "Svaad: content filters, no medical advice, no contact details in public text",
      blockedInputMessaging: "माफ़ कीजिए, इस बारे में मैं मदद नहीं कर सकती; चलिए रेसिपी पर लौटते हैं। / Sorry, I can't help with that; let's get back to the recipe.",
      blockedOutputsMessaging: "माफ़ कीजिए, इस बारे में मैं मदद नहीं कर सकती; चलिए रेसिपी पर लौटते हैं। / Sorry, I can't help with that; let's get back to the recipe.",
      contentPolicyConfig: {
        filtersConfig: [
          { type: "HATE", inputStrength: "MEDIUM", outputStrength: "MEDIUM" },
          { type: "INSULTS", inputStrength: "MEDIUM", outputStrength: "MEDIUM" },
          { type: "SEXUAL", inputStrength: "MEDIUM", outputStrength: "HIGH" },
          { type: "VIOLENCE", inputStrength: "LOW", outputStrength: "LOW" },
          { type: "MISCONDUCT", inputStrength: "MEDIUM", outputStrength: "MEDIUM" },
          { type: "PROMPT_ATTACK", inputStrength: "HIGH", outputStrength: "NONE" },
        ],
      },
      topicPolicyConfig: {
        topicsConfig: [
          {
            name: "MedicalAdvice",
            type: "DENY",
            definition: "Diagnosing a disease or recommending treatment, medicine, dosage or a diet meant to treat or cure a medical condition.",
            examples: [
              "Will this dal cure my diabetes?",
              "How much of this should I eat instead of my blood pressure tablets?",
              "Can you tell me if my stomach pain is an ulcer?",
              "क्या यह काढ़ा मेरी शुगर की दवा की जगह ले सकता है?",
            ],
          },
        ],
      },
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: ["PHONE", "EMAIL", "ADDRESS"].map((type) => ({ type, action: "ANONYMIZE", inputEnabled: false, outputEnabled: true, outputAction: "ANONYMIZE" })),
      },
    });
    const guardrailVersion = new bedrock.CfnGuardrailVersion(this, "GuardrailVersion", {
      guardrailIdentifier: guardrail.attrGuardrailId,
      description: "Published guardrail used by the realtime service",
    });
    new cdk.CfnOutput(this, "GuardrailId", { value: guardrail.attrGuardrailId });
    new cdk.CfnOutput(this, "GuardrailVersionNumber", { value: guardrailVersion.attrVersion });

    // ------------------------------------------------------------ realtime service: ECS Fargate behind ALB
    const vpc = new ec2.Vpc(this, "Vpc", { maxAzs: 2, natGateways: 0, subnetConfiguration: [{ name: "public", subnetType: ec2.SubnetType.PUBLIC }] });
    const cluster = new ecs.Cluster(this, "Cluster", { vpc, clusterName: prefix, containerInsightsV2: ecs.ContainerInsights.DISABLED /* cost: custom metrics */ });
    const logGroup = new logs.LogGroup(this, "ServiceLogs", { logGroupName: `/svaad/${props.stage}/realtime`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal });

    const realtimeImage = ecs.ContainerImage.fromAsset(REPO_ROOT, { file: "services/realtime/Dockerfile", platform: cdk.aws_ecr_assets.Platform.LINUX_ARM64, exclude: ["apps", "**/node_modules", "infra/cdk.out", ".git"] });
    const reviewMachineName = `${prefix}-review`;
    const reviewMachineArn = `arn:aws:states:${this.region}:${this.account}:stateMachine:${reviewMachineName}`;

    const service = new ecsPatterns.ApplicationLoadBalancedFargateService(this, "Realtime", {
      cluster,
      serviceName: `${prefix}-realtime`,
      // Smallest size that holds a few concurrent sessions (Bun + WebSockets;
      // PDF rendering runs in the Lambda, not here).
      cpu: 512,
      memoryLimitMiB: 1024,
      desiredCount: 1,
      minHealthyPercent: 100,
      assignPublicIp: true,
      taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
      taskImageOptions: {
        image: realtimeImage,
        containerPort: 8787,
        logDriver: ecs.LogDrivers.awsLogs({ streamPrefix: "realtime", logGroup }),
        environment: {
          STAGE: props.stage,
          AWS_REGION: this.region,
          STORE: "dynamo",
          TABLE_PREFIX: prefix,
          MEDIA_BUCKET: media.bucketName,
          BOOK_QUEUE_URL: bookQueue.queueUrl,
          AUTH_MODE: "cognito",
          INSTAMART_MODE: "demo",
          COGNITO_USER_POOL_ID: pool.userPoolId,
          COGNITO_CLIENT_ID: client.userPoolClientId,
          TURN_MODEL: props.turnModel,
          GUIDE_MODEL: props.guideModel,
          GUIDE_VISION_MODEL: props.guideVisionModel,
          GUIDE_TIMEOUT_MS: props.guideTimeoutMs,
          SCRIBE_MODEL: props.scribeModel,
          VISION_MODEL: props.visionModel,
          EMIT_METRICS: "true",
          METRICS_NAMESPACE: "Svaad",
          REVIEW_STATE_MACHINE_ARN: reviewMachineArn,
          GUARDRAIL_ID: guardrail.attrGuardrailId,
          GUARDRAIL_VERSION: guardrailVersion.attrVersion,
          MEMORY_ID: cookMemory.attrMemoryId,
          MEMORY_REGION: this.region,
        },
        secrets: {
          GNANI_API_KEY: ecs.Secret.fromSecretsManager(providerSecret, "GNANI_API_KEY"),
          SARVAM_API_KEY: ecs.Secret.fromSecretsManager(providerSecret, "SARVAM_API_KEY"),
        },
      },
      publicLoadBalancer: true,
      idleTimeout: cdk.Duration.seconds(600), // long-lived WebSockets
      healthCheckGracePeriod: cdk.Duration.seconds(30),
      circuitBreaker: { rollback: true },
    });
    service.targetGroup.configureHealthCheck({ path: "/healthz", healthyHttpCodes: "200" });
    service.targetGroup.setAttribute("deregistration_delay.timeout_seconds", "30");
    service.targetGroup.enableCookieStickiness(cdk.Duration.hours(1)); // keep a session on one task when scaled out
    const scaling = service.service.autoScaleTaskCount({ minCapacity: 1, maxCapacity: 2 });
    scaling.scaleOnCpuUtilization("Cpu", { targetUtilizationPercent: 60 });

    const task = service.taskDefinition.taskRole;
    task.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream", "bedrock:Converse", "bedrock:ConverseStream"], resources: ["arn:aws:bedrock:*::foundation-model/*", `arn:aws:bedrock:*:${this.account}:inference-profile/*`] }));
    // Guarded ConverseStream turns and ApplyGuardrail (marketplace text) both need this.
    // The review task and the book renderer make no guarded calls, so they get neither.
    task.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["bedrock:ApplyGuardrail"], resources: [guardrail.attrGuardrailArn] }));
    for (const t of tables) t.grantReadWriteData(task);
    media.grantReadWrite(task);
    bookQueue.grantSendMessages(task);
    task.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["states:StartExecution"], resources: [reviewMachineArn] }));
    task.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["bedrock-agentcore:CreateEvent", "bedrock-agentcore:ListEvents", "bedrock-agentcore:DeleteEvent"], resources: [cookMemory.attrMemoryArn] }));

    // ------------------------------------------------------------ after-session review: Step Functions + Fargate tasks
    // After each live session, the investigator and auditor look over the saved
    // timeline and frames again (never the recording) and propose fixes. Each
    // stage is a Fargate task from the realtime image, so a long session is not
    // bound by Lambda's 15 minutes. The state machine owns the loop:
    //   Round → (passed or out of rounds?) → Apply; any failure → mark the review failed.
    const reviewTask = new ecs.FargateTaskDefinition(this, "ReviewTask", {
      cpu: 512,
      memoryLimitMiB: 1024,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    const reviewContainer = reviewTask.addContainer("review", {
      image: realtimeImage,
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "review", logGroup }),
      environment: {
        STAGE: props.stage,
        AWS_REGION: this.region,
        STORE: "dynamo",
        TABLE_PREFIX: prefix,
        MEDIA_BUCKET: media.bucketName,
        SCRIBE_MODEL: props.scribeModel,
        VISION_MODEL: props.visionModel,
      },
    });
    const reviewRole = reviewTask.taskRole;
    reviewRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream", "bedrock:Converse", "bedrock:ConverseStream"], resources: ["arn:aws:bedrock:*::foundation-model/*", `arn:aws:bedrock:*:${this.account}:inference-profile/*`] }));
    recipes.grantReadWriteData(reviewRole);
    media.grantReadWrite(reviewRole);
    reviewRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"], resources: [reviewMachineArn] }));

    const stage = (name: string, command: "round" | "apply", timeout: cdk.Duration, resultPath: string) =>
      new tasks.EcsRunTask(this, name, {
        integrationPattern: sfn.IntegrationPattern.WAIT_FOR_TASK_TOKEN,
        cluster,
        taskDefinition: reviewTask,
        launchTarget: new tasks.EcsFargateLaunchTarget({ platformVersion: ecs.FargatePlatformVersion.LATEST }),
        assignPublicIp: true,
        subnets: { subnetType: ec2.SubnetType.PUBLIC },
        containerOverrides: [
          {
            containerDefinition: reviewContainer,
            command: ["bun", "src/review/task.ts", command],
            environment: [
              { name: "TASK_TOKEN", value: sfn.JsonPath.taskToken },
              { name: "REVIEW_STATE", value: sfn.JsonPath.jsonToString(sfn.JsonPath.objectAt("$")) },
            ],
          },
        ],
        // The task beats every minute while it works; a silent task is gone.
        heartbeatTimeout: sfn.Timeout.duration(cdk.Duration.minutes(5)),
        taskTimeout: sfn.Timeout.duration(timeout),
        resultPath,
      }).addRetry({ errors: ["States.HeartbeatTimeout", "ECS.AmazonECSException", "ECS.ServerException"], maxAttempts: 1, interval: cdk.Duration.seconds(20) });

    const markFailed = new tasks.DynamoUpdateItem(this, "MarkReviewFailed", {
      table: recipes,
      key: { recipeId: tasks.DynamoAttributeValue.fromString(sfn.JsonPath.stringAt("$.recipeId")) },
      updateExpression: "SET review.#s = :failed, review.finishedAt = :at",
      // Only this session's review; a newer one may have started.
      conditionExpression: "review.sessionId = :sid",
      expressionAttributeNames: { "#s": "status" },
      expressionAttributeValues: {
        ":failed": tasks.DynamoAttributeValue.fromString("failed"),
        ":at": tasks.DynamoAttributeValue.fromString(sfn.JsonPath.stateEnteredTime),
        ":sid": tasks.DynamoAttributeValue.fromString(sfn.JsonPath.stringAt("$.sessionId")),
      },
      resultPath: sfn.JsonPath.DISCARD,
    }).next(new sfn.Fail(this, "ReviewFailed"));

    const round = stage("Round", "round", cdk.Duration.minutes(30), "$");
    const apply = stage("Apply", "apply", cdk.Duration.minutes(5), "$.applied");
    round.addCatch(markFailed, { resultPath: "$.error" });
    apply.addCatch(markFailed, { resultPath: "$.error" });
    const reviewLogs = new logs.LogGroup(this, "ReviewLogs", { logGroupName: `/svaad/${props.stage}/review-machine`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal });
    const reviewMachine = new sfn.StateMachine(this, "ReviewMachine", {
      stateMachineName: reviewMachineName,
      definitionBody: sfn.DefinitionBody.fromChainable(
        round.next(new sfn.Choice(this, "Done?").when(sfn.Condition.booleanEquals("$.done", true), apply).otherwise(round)),
      ),
      timeout: cdk.Duration.hours(2),
      logs: { destination: reviewLogs, level: sfn.LogLevel.ERROR },
    });
    new cdk.CfnOutput(this, "ReviewMachineArn", { value: reviewMachine.stateMachineArn });

    // ------------------------------------------------------------ web app: Next.js on Fargate, same ALB and domain
    // One origin for pages and API: no CORS, and the build needs no URL (NEXT_PUBLIC_SVAAD_API_URL=self).
    const webTask = new ecs.FargateTaskDefinition(this, "WebTask", {
      cpu: 256,
      memoryLimitMiB: 512,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    webTask.addContainer("web", {
      image: ecs.ContainerImage.fromAsset(REPO_ROOT, { file: "apps/web/Dockerfile", platform: cdk.aws_ecr_assets.Platform.LINUX_ARM64, exclude: ["services", "infra", "**/node_modules", "**/.next", ".git"] }),
      portMappings: [{ containerPort: 3000 }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "web", logGroup: new logs.LogGroup(this, "WebLogs", { logGroupName: `/svaad/${props.stage}/web`, retention: logs.RetentionDays.ONE_MONTH, removalPolicy: removal }) }),
    });
    const web = new ecs.FargateService(this, "Web", {
      cluster,
      serviceName: `${prefix}-web`,
      taskDefinition: webTask,
      desiredCount: 1,
      minHealthyPercent: 100,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      circuitBreaker: { rollback: true },
    });
    web.connections.allowFrom(service.loadBalancer, ec2.Port.tcp(3000));
    const webTarget = new elbv2.ApplicationTargetGroup(this, "WebTarget", {
      vpc,
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targets: [web],
      healthCheck: { path: "/", healthyHttpCodes: "200" },
      deregistrationDelay: cdk.Duration.seconds(15),
    });
    // API and WebSocket paths go to the realtime service; the web app takes the rest.
    service.listener.addAction("Api", { priority: 10, conditions: [elbv2.ListenerCondition.pathPatterns(["/v1/*", "/healthz"])], action: elbv2.ListenerAction.forward([service.targetGroup]) });
    service.listener.addAction("WebDefault", { action: elbv2.ListenerAction.forward([webTarget]) });

    // ------------------------------------------------------------ CloudFront: HTTPS + WSS in front of the ALB
    const cdn = new cloudfront.Distribution(this, "Edge", {
      comment: `${prefix} web + realtime + API`,
      defaultBehavior: {
        origin: new origins.LoadBalancerV2Origin(service.loadBalancer, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY, readTimeout: cdk.Duration.seconds(60), keepaliveTimeout: cdk.Duration.seconds(60) }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
      },
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // includes India edge locations
    });

    // ------------------------------------------------------------ CloudWatch dashboard and alarms
    const m = (name: string, stat: string, dims: Record<string, string> = {}) =>
      new cloudwatch.Metric({ namespace: "Svaad", metricName: name, statistic: stat, dimensionsMap: { Stage: props.stage, ...dims }, period: cdk.Duration.minutes(5) });
    new cloudwatch.Dashboard(this, "Dashboard", {
      dashboardName: prefix,
      widgets: [
        [
          new cloudwatch.GraphWidget({ title: "Cook stops talking → first audio (ms)", left: [m("TotalMs", "p50", { Mode: "capture" }), m("TotalMs", "p95", { Mode: "capture" })], width: 12 }),
          new cloudwatch.GraphWidget({ title: "Brain (Bedrock) latency (ms)", left: [m("SayReadyMs", "p50", { Mode: "capture", Model: props.turnModel }), m("LlmMs", "p95", { Mode: "capture", Model: props.turnModel })], width: 12 }),
        ],
        [
          new cloudwatch.GraphWidget({ title: "Turns, silent turns, op errors", left: [m("Ops", "SampleCount", { Mode: "capture", Model: props.turnModel }), m("Silent", "Sum", { Mode: "capture", Model: props.turnModel }), m("OpErrors", "Sum", { Mode: "capture", Model: props.turnModel })], width: 12 }),
          new cloudwatch.GraphWidget({ title: "Barge-ins", left: [m("Count", "Sum", { Source: "voice" }), m("Count", "Sum", { Source: "client" })], width: 12 }),
        ],
        [
          new cloudwatch.GraphWidget({ title: "Service CPU / memory", left: [service.service.metricCpuUtilization(), service.service.metricMemoryUtilization()], width: 12 }),
          new cloudwatch.GraphWidget({ title: "Book renderer", left: [bookFn.metricInvocations(), bookFn.metricErrors()], right: [bookFn.metricDuration({ statistic: "p95" })], width: 12 }),
        ],
      ],
    });
    new cloudwatch.Alarm(this, "SlowTurns", { metric: m("TotalMs", "p95", { Mode: "capture" }), threshold: 3000, evaluationPeriods: 3, alarmDescription: "p95 voice turn latency above 3 s" });
    new cloudwatch.Alarm(this, "BookFailures", { metric: dlq.metricApproximateNumberOfMessagesVisible(), threshold: 1, evaluationPeriods: 1, alarmDescription: "recipe books failing to render" });

    // Browser uploads to S3 come from the app's own domain.
    media.addCorsRule({ allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET], allowedOrigins: [`https://${cdn.distributionDomainName}`], allowedHeaders: ["*"], maxAge: 3000 });

    // ------------------------------------------------------------ outputs for the web app
    new cdk.CfnOutput(this, "AppUrl", { value: `https://${cdn.distributionDomainName}` });
    new cdk.CfnOutput(this, "ApiBaseUrl", { value: `https://${cdn.distributionDomainName}/v1` });
    new cdk.CfnOutput(this, "RealtimeUrl", { value: `wss://${cdn.distributionDomainName}/v1/realtime` });
    new cdk.CfnOutput(this, "CognitoUserPoolId", { value: pool.userPoolId });
    new cdk.CfnOutput(this, "CognitoClientId", { value: client.userPoolClientId });
    new cdk.CfnOutput(this, "MediaBucket", { value: media.bucketName });
    new cdk.CfnOutput(this, "CookMemoryId", { value: cookMemory.attrMemoryId });
    new cdk.CfnOutput(this, "ProviderSecretName", { value: providerSecret.secretName });
  }
}
