import { createPrivateKey, sign } from "crypto";
import * as oidc from "openid-client";

/* Sign in with Apple on the web (OpenID Connect, authorization code flow).

   Differences from Google:
   - The client secret is a short-lived JWT signed with the developer's private
     key (a .p8 file from developer.apple.com).
   - Because the email address is requested, Apple answers with a form POST
     from its own site instead of a redirect (response_mode=form_post).
   - Users can hide their address. The email is then a relay address at
     privaterelay.appleid.com.
   - When an account is deleted, Apple wants its token revoked. */

const ISSUER = "https://appleid.apple.com";
const SECRET_MAX_AGE = 5 * 60;

// Railway may store the key's line breaks as a literal \n.
const readKey = (text) => createPrivateKey(String(text).trim().replaceAll("\\n", "\n"));

export function createAppleAuth({ clientId, teamId, keyId, privateKey, fetch: customFetch }) {
  const key = readKey(privateKey);

  function clientSecret() {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${encode({ alg: "ES256", kid: keyId })}.${encode({ iss: teamId, iat: now, exp: now + SECRET_MAX_AGE, aud: ISSUER, sub: clientId })}`;
    return `${input}.${sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  }

  const config = new oidc.Configuration(
    {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/auth/authorize`,
      token_endpoint: `${ISSUER}/auth/token`,
      revocation_endpoint: `${ISSUER}/auth/revoke`,
      jwks_uri: `${ISSUER}/auth/keys`,
    },
    clientId,
    undefined,
    (_server, client, body) => {
      body.set("client_id", client.client_id);
      body.set("client_secret", clientSecret());
    },
  );
  if (customFetch) config[oidc.customFetch] = customFetch;

  return {
    async start({ redirectUri }) {
      const checks = { state: oidc.randomState(), nonce: oidc.randomNonce() };
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        response_type: "code",
        response_mode: "form_post",
        scope: "email",
        state: checks.state,
        nonce: checks.nonce,
      });
      return { url: url.href, checks };
    },

    // `callbackUrl` is the public callback URL with Apple's form fields as its query.
    async finish({ callbackUrl, checks }) {
      const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      return {
        sub: String(claims.sub),
        email: typeof claims.email === "string" ? claims.email.toLowerCase() : "",
        // Apple sends this as a boolean or as text.
        emailVerified: claims.email_verified === true || claims.email_verified === "true",
        name: "",
        refreshToken: tokens.refresh_token || null,
      };
    },

    async revoke(refreshToken) {
      await oidc.tokenRevocation(config, refreshToken, { token_type_hint: "refresh_token" });
    },
  };
}
