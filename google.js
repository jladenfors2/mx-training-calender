import * as oidc from "openid-client";

/* Google sign-in with OpenID Connect (authorization code flow with PKCE),
   using openid-client. Google's settings are discovered on first use and
   cached. The app only needs the ID token's claims: who the user is. */
export function createGoogleAuth({ clientId, clientSecret }) {
  let configPromise = null;
  function config() {
    configPromise ??= oidc.discovery(new URL("https://accounts.google.com"), clientId, clientSecret).catch((err) => {
      configPromise = null;
      throw err;
    });
    return configPromise;
  }

  return {
    // Returns the URL to send the browser to, and the values that must come
    // back unchanged (kept in a short-lived signed cookie meanwhile).
    async start({ redirectUri }) {
      const verifier = oidc.randomPKCECodeVerifier();
      const checks = { verifier, state: oidc.randomState(), nonce: oidc.randomNonce() };
      const url = oidc.buildAuthorizationUrl(await config(), {
        redirect_uri: redirectUri,
        scope: "openid email profile",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
        state: checks.state,
        nonce: checks.nonce,
        prompt: "select_account",
      });
      return { url: url.href, checks };
    },

    // `callbackUrl` is the full public callback URL including Google's query.
    async finish({ callbackUrl, checks }) {
      const tokens = await oidc.authorizationCodeGrant(await config(), callbackUrl, {
        pkceCodeVerifier: checks.verifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      return {
        sub: String(claims.sub),
        email: typeof claims.email === "string" ? claims.email.toLowerCase() : "",
        emailVerified: claims.email_verified === true,
        name: typeof claims.name === "string" ? claims.name : "",
      };
    },
  };
}
