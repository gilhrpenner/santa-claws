import type { createClient } from "@workos-inc/authkit-js";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { publicName } from "../../shared/publicName";
import type { Connection } from "./convex";

type Client = Awaited<ReturnType<typeof createClient>>;
export type Finished = { id: Id<"runs">; haul: number; nickname: string };
type Pending = Finished & { view: string | null };

const clientId = import.meta.env.VITE_WORKOS_CLIENT_ID as string | undefined;
export const canSignIn = !!clientId;

const callback = "/callback";
const key = "santa-claws.save";

/** The haul somebody left to sign in for. Signing in reloads the page. */
export function pendingHaul(): Pending | null {
  if (!canSignIn) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return typeof saved?.id === "string" &&
      typeof saved.haul === "number" &&
      typeof saved.nickname === "string"
      ? saved
      : null;
  } catch {
    return null;
  }
}

export function forgetHaul() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage blocked. */
  }
}

export const returning = () => location.pathname === callback;

function leaveCallback() {
  if (!returning()) return;
  const view = pendingHaul()?.view;
  history.replaceState({}, "", "/" + (view ? "?" + new URLSearchParams({ view }) : ""));
}

/** Before the first render: the page picks its scene from the query, which signing in dropped. */
export function restoreView() {
  if (!returning()) return;
  const pending = pendingHaul();
  if (!pending) return leaveCallback();
  const params = new URLSearchParams(location.search);
  if (pending.view) params.set("view", pending.view);
  history.replaceState({}, "", callback + "?" + params);
}

let client: Promise<Client> | undefined;
// Loaded only when somebody wants to save, so guests never wait for or talk to WorkOS.
function open() {
  return (client ??= import("@workos-inc/authkit-js")
    .then(({ createClient }) =>
      createClient(clientId!, { redirectUri: location.origin + callback }),
    )
    .catch((error) => {
      client = undefined;
      throw error;
    })
    .finally(leaveCallback));
}

/** The GitHub first name a player could choose to show, or null when nobody is signed in. */
export async function githubName() {
  const user = (await open()).getUser();
  return user && publicName(user.firstName);
}

/** Straight to GitHub, unless that just failed. WorkOS's `hosted` page can finish checks this app
 * has no screens for, such as confirming an email. */
export async function signIn({ id, haul, nickname }: Finished, hosted: boolean) {
  const url = new URL(await (await open()).getSignInUrl());
  if (!hosted) url.searchParams.set("provider", "GitHubOAuth");
  const view = new URLSearchParams(location.search).get("view");
  sessionStorage.setItem(key, JSON.stringify({ id, haul, nickname, view } satisfies Pending));
  location.assign(url);
}

export async function saveHaul(
  { client: game, key: playerKey }: Connection,
  runId: Id<"runs">,
  choice: { github: boolean; name: string },
) {
  const auth = await open();
  let token;
  try {
    token = await auth.getAccessToken();
  } catch (error) {
    if (!auth.getUser()) return "sign in";
    throw error;
  }
  // Not the game's own connection: that one pauses while it waits for a token.
  const http = new ConvexHttpClient(game.url, { auth: token, logger: false });
  return http.action(api.runs.save, { playerKey, runId, ...choice });
}
