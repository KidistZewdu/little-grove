# Little Grove deployment

## Single school

Run one Little Grove process on the same host as the SQLite file. Put the application data on a persistent local volume and give the service account access to that directory. Monitor the public HTTPS health URL and available disk space.

[NGINX](nginx.conf) terminates HTTPS, redirects HTTP, and forwards requests to `127.0.0.1:4173`. It overwrites forwarded client details. Before installing the example, use your school’s host name and valid certificate paths. Run nginx -t on the deployment host before activating this configuration. Configure the Node service with the following environment and build the app before starting it.

```text
LITTLE_GROVE_ORIGIN=https://grove.example.com
LITTLE_GROVE_DATA_DIR=/var/lib/little-grove
PORT=4173
```

Run `npm ci`, `npm run build`, and `npm start`. Verify `/api/health` through NGINX. HTTPS mode expects an existing administrator with a password. For a hosted demonstration, initialize an isolated directory with `npm run demo` before starting the HTTPS service. Use fictional records for demonstrations.

## Recovery

Use the [backup and restore commands](../README.md#back-up-and-recover-a-workspace) for on-demand snapshots. [Litestream](litestream.yml) continuously replicates committed SQLite changes to a recovery location. Mount the example destination on separate storage with access restricted to the service account. For protection against loss of the entire host, use an approved off-host destination with access controls and encryption at rest. Monitor replication errors and test restoring into a fresh directory.

```sh
litestream replicate -config /etc/little-grove/litestream.yml
litestream restore -o /var/lib/little-grove-rehearsal/replica.sqlite file:///mnt/little-grove-recovery/replica
npm run db:restore -- /var/lib/little-grove-rehearsal/replica.sqlite /var/lib/little-grove-rehearsal/restored
```

Use the final directory for a recovery preview with its own port. The final command clears copied sign-in sessions. This is asynchronous disaster recovery. Operators choose when to restore and switch the service.

## Scaling decisions

SQLite stores accounts, sessions, and school records. One school deployment uses one application process. Redis becomes useful if multiple application replicas need a shared login limiter or faster distributed session access. If the deployment needs multiple active hosts with concurrent writes or automatic failover, move to a managed client/server database with replication first. [SQLite WAL limits](https://www.sqlite.org/wal.html) · [Redis session store](https://redis.io/docs/latest/develop/use-cases/session-store/)
