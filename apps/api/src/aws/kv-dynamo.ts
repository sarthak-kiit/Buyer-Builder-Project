import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { BatchGetCommand, DeleteCommand, DynamoDBDocumentClient, PutCommand, QueryCommand, UpdateCommand, type BatchGetCommandOutput, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import type { Kv } from "../ports";

/**
 * One table with keys pk and sk, and an index "bySk" that swaps them:
 *   user#<id>  saved#<flat>   a saved flat (the index answers "who saved this flat?")
 *   flat#<id>  views          a counter
 *   claim#<k>  claim          a used key, deleted by DynamoDB after ttl
 */
export function createDynamoKv(table: string, doc = DynamoDBDocumentClient.from(new DynamoDBClient({}))): Kv {
  async function all(input: Omit<QueryCommandInput, "TableName">) {
    const items: Record<string, unknown>[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const page = await doc.send(new QueryCommand({ TableName: table, ...input, ExclusiveStartKey }));
      items.push(...(page.Items ?? []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }
  return {
    async save(userId, flatId, at) {
      await doc.send(new UpdateCommand({ TableName: table, Key: { pk: `user#${userId}`, sk: `saved#${flatId}` }, UpdateExpression: "SET #at = if_not_exists(#at, :at)", ExpressionAttributeNames: { "#at": "at" }, ExpressionAttributeValues: { ":at": at } }));
    },
    async unsave(userId, flatId) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `user#${userId}`, sk: `saved#${flatId}` } })); },
    async savedBy(userId) {
      const items = await all({ KeyConditionExpression: "pk = :pk AND begins_with(sk, :s)", ExpressionAttributeValues: { ":pk": `user#${userId}`, ":s": "saved#" } });
      return items.map((i) => ({ flatId: String(i.sk).slice(6), at: String(i.at) })).sort((a, b) => b.at.localeCompare(a.at));
    },
    async saversOf(flatId) {
      const items = await all({ IndexName: "bySk", KeyConditionExpression: "sk = :sk", ExpressionAttributeValues: { ":sk": `saved#${flatId}` } });
      return items.map((i) => String(i.pk).slice(5));
    },
    async addView(flatId) { await doc.send(new UpdateCommand({ TableName: table, Key: { pk: `flat#${flatId}`, sk: "views" }, UpdateExpression: "ADD n :one", ExpressionAttributeValues: { ":one": 1 } })); },
    async viewCounts(flatIds) {
      const out: Record<string, number> = Object.fromEntries(flatIds.map((id) => [id, 0]));
      const ids = [...new Set(flatIds)];
      for (let i = 0; i < ids.length; i += 100) {
        let keys: Record<string, unknown>[] | undefined = ids.slice(i, i + 100).map((id) => ({ pk: `flat#${id}`, sk: "views" }));
        // DynamoDB may leave some keys for a second call when it is busy.
        for (let round = 0; keys?.length && round < 5; round++) {
          const res: BatchGetCommandOutput = await doc.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: keys } } }));
          for (const item of res.Responses?.[table] ?? []) out[String(item.pk).slice(5)] = Number(item.n);
          keys = res.UnprocessedKeys?.[table]?.Keys;
        }
      }
      return out;
    },
    async claimOnce(key, ttlSeconds) {
      const now = Math.floor(Date.now() / 1000);
      try {
        // DynamoDB deletes old items late, so an ended claim is also checked here.
        await doc.send(new PutCommand({ TableName: table, Item: { pk: `claim#${key}`, sk: "claim", ttl: now + ttlSeconds }, ConditionExpression: "attribute_not_exists(pk) OR #ttl <= :now", ExpressionAttributeNames: { "#ttl": "ttl" }, ExpressionAttributeValues: { ":now": now } }));
        return true;
      } catch (e) {
        if ((e as Error).name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    async releaseClaim(key) { await doc.send(new DeleteCommand({ TableName: table, Key: { pk: `claim#${key}`, sk: "claim" } })); },
  };
}
