# Deployment boundary

This export is for local owner review only. Do not create a repository, add a remote, initialize history, publish workflows, deploy or upload any file until the owner approves the final manifest.

If online deployment is later approved, review server/runtimeConfig.ts, server/auth.ts, server/securityHeaders.ts and the Supabase migration. Production requires its own server-side credentials, HTTPS Supabase configuration, allowed account IDs and correctly configured RLS. Browser publishable configuration is not a substitute for access controls. Never place provider secrets in a frontend bundle or repository. Validate synchronization, account isolation, HTTPS, backups and rollback separately.

The source export is not a backup of credentials, personal memories or voice recordings. Those require a separate private backup outside GitHub. No production profile was accessed during preparation.
