/**
 * DynamoDB store. One table per entity (names `${prefix}-users` etc., created by
 * the CDK stack in infra/):
 *   users      pk userId
 *   recipes    pk recipeId            GSI byOwner (ownerId, updatedAt)
 *   sessions   pk sessionId           GSI byRecipe (recipeId, startedAt)
 *   listings   pk listingId           GSI byCook (cookId, publishedAt), GSI byVisibility (visibility, publishedAt)
 *   purchases  pk buyerId, sk listingId   GSI byCook (cookId, purchasedAt)
 * Cook facts (cook memory, when AgentCore Memory is not configured) live in the
 * users table under `mem#{userId}`, like credentials under `cred#{email}`; a
 * Swiggy Instamart link (sealed tokens) under `swiggy#{userId}`.
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { CookFact, Purchase, UserProfile } from "@svaad/contracts";
import type { Credential, FeedbackRecord, InstamartLink, ListingRecord, RecipeRecord, SessionRecord, Store } from "./types";

export class DynamoStore implements Store {
  private readonly db: DynamoDBDocumentClient;
  private readonly t: Record<"users" | "recipes" | "sessions" | "listings" | "purchases", string>;

  constructor(prefix: string, region: string) {
    this.db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
      marshallOptions: { removeUndefinedValues: true, convertClassInstanceToMap: true },
    });
    this.t = {
      users: `${prefix}-users`,
      recipes: `${prefix}-recipes`,
      sessions: `${prefix}-sessions`,
      listings: `${prefix}-listings`,
      purchases: `${prefix}-purchases`,
    };
  }

  private async get<T>(table: string, key: Record<string, string>): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: table, Key: key }));
    return (r.Item as T) ?? null;
  }
  private async put(table: string, item: object) {
    await this.db.send(new PutCommand({ TableName: table, Item: item }));
  }
  private async query<T>(table: string, index: string, keyName: string, keyValue: string, newestFirst = true): Promise<T[]> {
    const out: T[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(
        new QueryCommand({
          TableName: table,
          IndexName: index,
          KeyConditionExpression: "#k = :v",
          ExpressionAttributeNames: { "#k": keyName },
          ExpressionAttributeValues: { ":v": keyValue },
          ScanIndexForward: !newestFirst,
          ExclusiveStartKey: start,
        }),
      );
      out.push(...((r.Items as T[]) ?? []));
      start = r.LastEvaluatedKey;
    } while (start && out.length < 500);
    return out;
  }

  async getCredential(email: string) {
    const item = await this.get<Credential & { userId: string }>(this.t.users, { userId: `cred#${email}` });
    return item ? { ...item, userId: (item as unknown as { ownerId: string }).ownerId } : null;
  }
  putCredential(c: Credential) {
    return this.put(this.t.users, { ...c, userId: `cred#${c.email}`, ownerId: c.userId });
  }
  getUser(userId: string) {
    return this.get<UserProfile>(this.t.users, { userId });
  }
  putUser(u: UserProfile) {
    return this.put(this.t.users, u);
  }
  getRecipe(recipeId: string) {
    return this.get<RecipeRecord>(this.t.recipes, { recipeId });
  }
  putRecipe(r: RecipeRecord) {
    return this.put(this.t.recipes, r);
  }
  async deleteRecipe(recipeId: string) {
    const records = await this.listFeedback(recipeId);
    for (const { item } of records) {
      await this.db.send(new DeleteCommand({ TableName: this.t.purchases, Key: { buyerId: `feedback#${recipeId}`, listingId: item.id } }));
    }
    await this.db.send(new DeleteCommand({ TableName: this.t.recipes, Key: { recipeId } }));
  }
  listRecipesByOwner(ownerId: string) {
    return this.query<RecipeRecord>(this.t.recipes, "byOwner", "ownerId", ownerId);
  }
  putSession(s: SessionRecord) {
    // Keep items well under the 400 KB limit.
    return this.put(this.t.sessions, { ...s, turns: s.turns.slice(-400) });
  }
  getListing(listingId: string) {
    return this.get<ListingRecord>(this.t.listings, { listingId });
  }
  putListing(l: ListingRecord) {
    return this.put(this.t.listings, l);
  }
  async deleteListing(listingId: string) {
    await this.db.send(new DeleteCommand({ TableName: this.t.listings, Key: { listingId } }));
  }
  listPublicListings() {
    return this.query<ListingRecord>(this.t.listings, "byVisibility", "visibility", "public");
  }
  listListingsByCook(cookId: string) {
    return this.query<ListingRecord>(this.t.listings, "byCook", "cookId", cookId);
  }
  getPurchase(buyerId: string, listingId: string) {
    return this.get<Purchase>(this.t.purchases, { buyerId, listingId });
  }
  async putPurchase(p: Purchase) {
    try {
      await this.db.send(new PutCommand({ TableName: this.t.purchases, Item: p, ConditionExpression: "attribute_not_exists(buyerId)" }));
      return true;
    } catch (e) {
      if ((e as Error).name === "ConditionalCheckFailedException") return false;
      throw e;
    }
  }
  async listPurchasesByBuyer(buyerId: string) {
    const r = await this.db.send(
      new QueryCommand({
        TableName: this.t.purchases,
        KeyConditionExpression: "buyerId = :b",
        ExpressionAttributeValues: { ":b": buyerId },
      }),
    );
    return ((r.Items as Purchase[]) ?? []).sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
  }
  listPurchasesByCook(cookId: string) {
    return this.query<Purchase>(this.t.purchases, "byCook", "cookId", cookId);
  }
  async getCookFacts(userId: string) {
    const item = await this.get<{ facts?: CookFact[] }>(this.t.users, { userId: `mem#${userId}` });
    return item?.facts ?? [];
  }
  putCookFacts(userId: string, facts: CookFact[]) {
    return this.put(this.t.users, { userId: `mem#${userId}`, ownerId: userId, facts });
  }

  async getInstamartLink(userId: string) {
    const item = await this.get<InstamartLink & { userId: string }>(this.t.users, { userId: `swiggy#${userId}` });
    return item ? { sealed: item.sealed, connectedAt: item.connectedAt } : null;
  }
  putInstamartLink(userId: string, link: InstamartLink) {
    return this.put(this.t.users, { userId: `swiggy#${userId}`, ownerId: userId, ...link });
  }
  async deleteInstamartLink(userId: string) {
    await this.db.send(new DeleteCommand({ TableName: this.t.users, Key: { userId: `swiggy#${userId}` } }));
  }

  // The purchases table has a composite key. Use a separate namespace with no
  // cookId so feedback never enters a buyer's purchases or the byCook index.
  async listFeedback(recipeId: string) {
    const rows: FeedbackRecord[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.db.send(new QueryCommand({
        TableName: this.t.purchases,
        KeyConditionExpression: "buyerId = :id",
        ExpressionAttributeValues: { ":id": `feedback#${recipeId}` },
        ConsistentRead: true,
        ExclusiveStartKey: start,
      }));
      for (const row of page.Items ?? []) rows.push(row.record as FeedbackRecord);
      start = page.LastEvaluatedKey;
    } while (start);
    return rows;
  }
  putFeedback(record: FeedbackRecord) {
    return this.put(this.t.purchases, {
      buyerId: `feedback#${record.item.recipeId}`, listingId: record.item.id, record,
    });
  }
}
