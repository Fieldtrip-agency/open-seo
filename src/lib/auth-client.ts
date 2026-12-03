import { createAuthClient } from "better-auth/react";
import { apiKeyClient } from "@better-auth/api-key/client";
import {
  genericOAuthClient,
  inferAdditionalFields,
  organizationClient,
} from "better-auth/client/plugins";
import { clearLastProjectId } from "@/client/lib/active-project";
import { captureClientEvent, resetAnalyticsUser } from "@/client/lib/posthog";
import { userAdditionalFields } from "@/lib/auth-options";
import { orgAccessControl, orgRoles } from "@/lib/org-permissions";
import { getSignInHrefForLocation } from "@/lib/auth-redirect";
import { usesBetterAuthClient } from "@/lib/auth-mode";
import { clearPersistedQueryCache } from "@/client/tanstack-db/persistCache";

export const authClient = createAuthClient({
  baseURL: typeof window !== "undefined" ? window.location.origin : "",
  plugins: [
    apiKeyClient(),
    // ac/roles must match the server plugin exactly, otherwise the client's
    // synchronous checkRolePermission evaluates against the defaults and
    // disagrees with the server.
    organizationClient({ ac: orgAccessControl, roles: orgRoles }),
    inferAdditionalFields({ user: userAdditionalFields }),
    // signIn.oauth2, for Sign in with ChatGPT (hosted only).
    genericOAuthClient(),
  ],
});

const IDLE_SESSION = {
  data: null,
  isPending: false,
  isRefetching: false,
  error: null,
  refetch: async () => ({ data: null, error: null }),
} as unknown as ReturnType<typeof authClient.useSession>;

/**
 * Wraps Better Auth's `useSession` so deployments without Better Auth accounts
 * (`cloudflare_access`, `local_noauth`, `everyapp`) never fire wasted
 * `/api/auth/get-session` requests on every page load.
 *
 * Auth mode is fixed for the document's lifetime (injected before hydration by
 * `runtimeAuthModeScript`), so the branch never changes across renders.
 */
export function useSession(): ReturnType<typeof authClient.useSession> {
  if (!usesBetterAuthClient()) {
    return IDLE_SESSION;
  }
  // oxlint-disable-next-line react-hooks/rules-of-hooks -- auth mode is constant for the document lifetime
  return authClient.useSession();
}

export function signOutAndRedirect() {
  const signInHref = getSignInHrefForLocation(window.location);
  captureClientEvent("auth:sign_out");
  resetAnalyticsUser();
  // The remembered project and cached queries belong to this account.
  clearLastProjectId();
  clearPersistedQueryCache();
  void authClient.signOut({
    fetchOptions: {
      onSuccess: () => {
        window.location.assign(signInHref);
      },
    },
  });
}
