import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";

/** Functions outside the private network reach the database only by calling a function inside it. */
export async function invoke<T>(functionName: string, payload: unknown, client: Pick<LambdaClient, "send"> = new LambdaClient({})): Promise<T> {
  const res = await client.send(new InvokeCommand({ FunctionName: functionName, Payload: new TextEncoder().encode(JSON.stringify(payload)) }));
  const text = new TextDecoder().decode(res.Payload);
  if (res.FunctionError) throw new Error(`${functionName} failed: ${text.slice(0, 500)}`);
  return JSON.parse(text || "null") as T;
}
