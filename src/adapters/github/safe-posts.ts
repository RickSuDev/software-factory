// #1560: the one point every write of the GitHub adapters goes through. It puts each `@name` in a text the factory posts
// in a code span, so a new kind of post is covered without its method doing anything for it.
import { safeMentions } from "../../core/mentions.ts";
import type { GitHubClient } from "./repo-host.ts";

/** `mentions` are logins the post mentions on purpose. `asWritten` sends a body that holds a person's text with their own mentions. */
export type PostOptions = { mentions?: string[] } | { asWritten: true };

/** A GitHub client that makes each text it posts safe. */
export type PostClient = {
  request(route: string, params?: Record<string, unknown>, post?: PostOptions): Promise<{ data: any }>;
  graphql: GitHubClient["graphql"];
};

/** `params` with its `body`, and the `body` of each of a review's `comments`, made safe. */
function safeParams(params: Record<string, unknown>, mentions?: string[]): Record<string, unknown> {
  const { body, comments } = params;
  return {
    ...params,
    ...(typeof body === "string" ? { body: safeMentions(body, mentions) } : {}),
    ...(Array.isArray(comments) ? { comments: comments.map((c: Record<string, unknown>) => safeParams(c, mentions)) } : {}),
  };
}

/** `client`'s `request`, with each text it posts made safe. */
export function safeRequest(client: Pick<GitHubClient, "request">): PostClient["request"] {
  return (route, params, post = {}) =>
    client.request(route, params && !("asWritten" in post) ? safeParams(params, post.mentions) : params);
}

/** `client` with each text it posts made safe, over REST and in a GraphQL mutation's `$body`. */
export function safePosts(client: GitHubClient): PostClient {
  return { request: safeRequest(client), graphql: (query, vars) => client.graphql(query, vars && safeParams(vars)) };
}
