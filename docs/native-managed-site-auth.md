# Native Client And Existing Private ChatGPT Site

## Outcome

**Native connection to the existing managed Site is not available under the documented current platform identity contract.** A browser opened on the existing private Site uses the same real D1 workspace; it is not a native API session. Do not claim the desired native feature is complete, ask the owner to paste a Site secret into the native app, or copy the Production workspace. No provider permissions, tokens, Site access policies or server authorization are changed by this work.

For a managed `.chatgpt.site` origin the native Connection sheet identifies the boundary, disables the ordinary bearer/Cloudflare flow, and offers to open the exact HTTPS Site origin in the system browser. This is an honest fallback only; the native client does not become Connected. Loopback and separately operated Cloudflare Access services remain supported as before. Custom Site domains are not detectable from their hostname; do not treat a custom managed Site domain as a compatible independent service.

## Verified Platform Contract

- [Sites Data And Connections](https://learn.chatgpt.com/docs/sites/data-and-connections) describes platform-owned interactive sign-in and the separate service credential. The latter clears the dispatch gate only; it does not convey a user principal. A separate application authorization would still be needed.
- The installed Sites identity guidance requires top-level browser navigation and same-origin relative return paths. Dispatch controls sign-in, sign-out and callback; the native client must not extract browser cookies, imitate those identity headers, implement the reserved callbacks or assume an embedded WebView supports sign-in.
- [Official SIWC Quickstart](https://developers.openai.com/siwc/quickstart) distinguishes a registered application identity flow from eligible Responses API plan access. Neither is documented as exchanging an app token for an existing private Site's owner identity.
- [Native Mobile SIWC Guide](https://developers.openai.com/siwc/native-mobile) describes a system-browser flow and registered callback or app-owned backend session; embedded sign-in can fail. It does not document a standalone macOS client session to an existing managed Site.
- [Request A Client ID](https://developers.openai.com/siwc/request-client-id) describes registration, exact redirect URLs, permissions and program eligibility. Registration/identity permissions have not been requested or provisioned.
- The Site-created MCP plugin is a supported ChatGPT/Codex connection, not a general owner-native API or an approval mechanism. Workbench currently authorizes owner reads/writes using the Site-scoped principal, with separate project-scoped agent reports. A service-only token is not an owner access token.
- On the actual owner-private existing Site, an unauthenticated GET of the state endpoint returned HTTP 401. No returned state was read, no platform credential was copied or tested, and no auth setting or Site audience was changed.

## What Would Enable Real Native Access

Prefer a future officially supported first-party native client authorization for the existing Site: system-browser sign-in with an exact registered callback, scoped token audience for the Site, server-verified Site owner principal, short expiry and revocation, and the current exact action preconditions. Verify both read and write on the existing isolated QA D1 workspace before production. This requires a documented platform contract that currently has not been established.

A separately authorized bridge architecture may be viable only if the owner approves an application registration or other supported identity provider, an independently authenticated backend, and limited service access to the existing Site. Keep any Site service credential in backend-only secret storage; never ship it in a native bundle or paste it into a native client. The backend would verify a registered OAuth/PKCE/nonce exchange, bind the externally authenticated user to the exact existing owner through an explicitly authorized account-linking process, issue short-lived revocable session credentials, and enforce the same workspace/operation scope and review gates. The existing Site would require a separately reviewed, narrowly authorized service endpoint with replay protection and explicit owner mapping; forwarding a bearer as a Site visitor is not valid. This design needs separate approval, threat modeling, supported platform/service configuration, and real end-to-end verification; none of it was provisioned here. No migration or second workspace is required by the proposed design.

## Verify Current Safe Handling

On native macOS enter the existing private managed Site origin. The sheet must clearly display Browser Access Only, with no manual token or Cloudflare sign-in control, and never claim a connected native session. Opening Existing Site opens that exact HTTPS origin in the system browser. The browser may prompt the owner to sign in through its normal supported flow. The existing connected browser Site remains authoritative. Cancel returns to the previous configuration; an unsupported programmatic connection attempt clears stale native records and token, remains disconnected, and sends no API request. Verify the existing loopback service still reconnects and native writes still use the same revisions and action guards.

Hosted native checks qualify these boundaries and separately test existing loopback/Cloudflare-client behavior. A genuine native owner session to the private managed Site is **not** verified.
