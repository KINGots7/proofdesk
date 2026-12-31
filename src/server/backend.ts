/**
 * Phase 2 backend clients for server routes (server-side only).
 *  - adminClient(): service_role (AWS SigV4 with the environment's role, RLS bypassed). Used ONLY by the contributor
 *    routes, which return only what a contributor may see.
 *  - userClient(jwt): the signed-in reviewer's own role (RLS applies), from the JWT the browser sends.
 */
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

const url = () => {
  const u = process.env.AMPLIFY_BACKEND_URL;
  if (!u) throw new Error("AMPLIFY_BACKEND_URL is not set (no backend)");
  return u;
};

let admin: ReturnType<typeof createClient> | null = null;
export function adminClient() {
  admin ??= createClient(url(), { awsCredentialsProvider: fromNodeProviderChain() });
  return admin;
}

export function userClient(jwt: string) {
  return createClient(url(), process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!, { webTokenProvider: () => jwt });
}
