import { UserManager } from "oidc-client-ts";

export async function connect() {
  const config = await (await fetch("/api/config")).json();
  if (config.simulation)
    return {
      simulation: true,
      // The local mock follows the Lambda map contract by default.
      globalModel:
        config.globalModel === true &&
        new URLSearchParams(location.search).get("model") === "global",
      headers: async () => ({}) as HeadersInit,
    };
  const { authority, clientId, domain } = config;
  // The emulator issues Cognito JWTs but has no hosted sign-in page.
  if (
    location.hostname === "127.0.0.1" &&
    authority?.startsWith("https://127.0.0.1:")
  ) {
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    if (token) {
      history.replaceState(null, "", "/");
      sessionStorage.setItem("viewer", token);
    }
    const jwt = sessionStorage.getItem("viewer");
    if (!jwt) throw new Error("Otwórz prywatny link z local-deploy.sh.");
    return {
      simulation: true,
      globalModel: false,
      headers: async () =>
        ({ "X-Weather-Token": "Bearer " + jwt }) as HeadersInit,
    };
  }
  const redirect = location.origin + "/";
  const manager = new UserManager({
    authority,
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid",
    metadata: {
      issuer: authority,
      authorization_endpoint: domain + "/oauth2/authorize",
      token_endpoint: domain + "/oauth2/token",
    },
    loadUserInfo: false,
    automaticSilentRenew: true,
  });
  if (new URLSearchParams(location.search).has("code")) {
    await manager.signinRedirectCallback();
    history.replaceState(null, "", "/");
  }
  async function headers() {
    const user = await manager.getUser();
    if (!user || user.expired) {
      await manager.signinRedirect();
      throw new Error("Trwa logowanie…");
    }
    return { Authorization: "Bearer " + user.access_token };
  }
  await headers();
  return {
    simulation: false,
    globalModel: false,
    headers,
    logout: async () => {
      await manager.removeUser();
      location.assign(
        domain +
          "/logout?" +
          new URLSearchParams({ client_id: clientId, logout_uri: redirect }),
      );
    },
  };
}
export type Session = Awaited<ReturnType<typeof connect>>;
