# Deploying the Hub with rollback

`scripts/deploy-hub.sh` replaces a Hub container on a docker host with a new
image, and goes back to the old one if the new one doesn't work. It needs bash,
docker, and GNU `flock`, `setsid`, `timeout`, `date` and `curl`; the user only
has to be in the docker group.

There are two container slots, `<name>-blue` and `<name>-green`. The Hub keeps
live state in memory and uses SQLite, so they never run at the same time: this
is a short restart with a proven image and a way back, not zero downtime.

Between two current Hubs the new one is healthy about half a second after the
old one is told to stop. During that time a placeholder container answers to
the alias, so that the proxy is refused at once; without it docker would ask
the host's DNS server for the name, which can take seconds.

## What a deploy does

1. Finds the running Hub by looking at which container uses the data volume.
2. Pulls the image and uses it to back up the live database into
   `backups-auto/` in the volume.
3. Rehearses: runs the new image on a copy of that backup with no network (so
   no webhook or Bot job fires), waits for `/healthz`, and stops it. If this
   fails, the live Hub is never touched.
4. Creates the idle slot, stops the live Hub, starts the new one and waits for
   it to be healthy, inside the container and at `HUB_PUBLIC_URL` if set.
5. On any failure from the stop on, including Ctrl-C or SIGTERM, stops the new
   container and starts the old one again. A dropped ssh session doesn't
   interrupt a deploy.

The database is never restored automatically, because that would lose writes
made since the backup. The script prints the command when a switch fails.

## First deploy

On the docker host, copy `scripts/deploy-hub.sh` and
`scripts/deploy-hub.example.conf`, then edit the config. `HUB_VOLUME`,
`HUB_DATA_DIR`, `HUB_DATABASE`, `HUB_NETWORK` and `HUB_ALIAS` must describe the
container that is running now; the proxy keeps dialing the same name.

```sh
mkdir -p ~/.config/offdesk-deploy
cp deploy-hub.example.conf ~/.config/offdesk-deploy/hub.conf
$EDITOR ~/.config/offdesk-deploy/hub.conf
./deploy-hub.sh init    # writes the env file; prints names, never values
./deploy-hub.sh deploy ghcr.io/zalify/offdesk-hub:<tag>
```

The old container is stopped and kept. A Hub from before this script ignores
SIGTERM, so that first stop takes 10 seconds.

After adopting a Compose container, **don't run `docker compose up` or `start`
for it again**: that would start a second Hub on the same database. Move its
Compose file aside. Watchtower ignores the slots (they carry its opt-out
label), but must not be set to revive stopped containers. Configuration changes
now go into the env file and take effect at the next deploy (deploying the same
image again is fine).

The new container gets only what the config names. The script warns if the old
one had other networks, mounts or published ports.

## Everyday use

```sh
./deploy-hub.sh deploy <image>   # --no-pull for an image that is only local
./deploy-hub.sh status
./deploy-hub.sh rollback
```

`rollback` switches to the container that ran before, with the database as it
is now. An older Hub may not cope with a newer database; if it doesn't become
healthy, the script switches back by itself. After a deploy that failed during
the switch there may be no rollback target left, because the idle slot was
replaced.

Everything is logged to
`~/.local/state/offdesk-deploy/<name>/deploy.log`.

## If it stopped halfway

A power cut or `kill -9` can't be handled by the script. At most one Hub comes
back after a reboot. Run `status`; if nothing is running, either
`docker update --restart unless-stopped <container>` and `docker start` it, or
deploy with `--allow-stopped`.

## Testing the script

`scripts/deploy-hub.test.sh` runs it against real containers: adoption, slot
alternation, images that fail in several ways, signals, and an outage
measurement through Caddy. It is for local use only, needs docker, and creates
only `bgtest-*` resources.
