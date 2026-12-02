# Enabling "Sign in with LinkedIn"

The code ships dark: `/api/config` reports `linkedinLogin: false` and `/api/auth/linkedin/start` returns 404 until both secrets exist. Never commit the secret.

1. Go to <https://www.linkedin.com/developers/apps> and **Create app**. It needs a LinkedIn Page to associate with and a logo. Avoid "LinkedIn" in the app name.
2. **Products** tab: request **Sign In with LinkedIn using OpenID Connect** (usually instant).
3. **Auth** tab: under *Authorized redirect URLs for your app* add `https://linkedinguessr.pages.dev/api/auth/linkedin/callback` (and your custom domain's equivalent, if any).
4. Copy the **Client ID** and **Primary Client Secret** from the Auth tab.
5. Add them as Pages secrets for Production (and Preview), in the Cloudflare dashboard (Workers & Pages -> linkedinguessr -> Settings -> Variables and Secrets) or:
   ```
   npx wrangler pages secret put LINKEDIN_CLIENT_ID --project-name linkedinguessr
   npx wrangler pages secret put LINKEDIN_CLIENT_SECRET --project-name linkedinguessr
   ```
6. Redeploy (secrets apply to the next deployment). Check `/api/config` shows `"linkedinLogin": true`.

Scopes are `openid profile email`. LinkedIn's userinfo returns the name, photo and email, but no profile URL, so players may paste theirs.
