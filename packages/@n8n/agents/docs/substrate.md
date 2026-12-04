# Substrate conversation workspaces

Select `N8N_INSTANCE_AI_SANDBOX_PROVIDER=substrate` and enable the Assistant or Agent sandbox. Use one main in regular execution mode. The server requires `SUBSTRATE_API_ENDPOINT` (gRPC host:port), `SUBSTRATE_SERVER_NAME` (TLS identity), `SUBSTRATE_ROUTER_URL` (HTTPS), `SUBSTRATE_ATESPACE` and `SUBSTRATE_ACTOR_TEMPLATE`. Mount readable files for `SUBSTRATE_CA_FILE`, `SUBSTRATE_TOKEN_FILE` and `SUBSTRATE_ROUTER_CREDENTIAL_FILE` (router client certificate and key in one PEM bundle).

Use a volumes-only ActorTemplate with a durable mount at `/home/user/workspace`. Its image must start the sandbox daemon and include the matching `@n8n/workflow-sdk` and TypeScript tools outside the mount. The Assistant writes workspace files but does not install these packages at runtime.

For a custom Agent, **Settings → Advanced → Sandbox internet access** selects the workspace Actor’s outbound policy:

| Effective setting | Actor policy |
| --- | --- |
| On | HTTP to all hosts on port 80 and TLS passthrough to all hosts on all ports. |
| Off | No egress rules. The workspace still runs local commands. |

Changing modes selects a different workspace identity, so an offline turn cannot reuse an Actor with public access. The instance policy `N8N_AGENTS_AI_SANDBOX_EGRESS_POLICY` sets the default (`opt-in` or `opt-out`); `disabled` forces access off. Knowledge sandboxes stay offline. The custom Agent switch does not change the Assistant sandbox or the ActorTemplate’s golden preparation policy.

n8n starts or resumes the Actor when the workspace is needed. A text-only exchange does not wake it or extend its lifetime. When a command specifies a timeout, n8n reserves the Actor until that timeout elapses from command dispatch, even if the command returns early or its stream disconnects. n8n requests asynchronous suspension five minutes after the last operation finishes or the last reservation expires, whichever is later. If the request fails, n8n retries after 10 seconds and then after another 30 seconds. New sandbox activity cancels pending retries and restarts the idle interval. Only durable volumes are snapshotted. If all attempts fail or the main process exits before suspension, the Actor may stay running. The operator owns retention and deletion.
