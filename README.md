<p align="center">
  <img src="app/img/logo.svg" alt="StreamISO" width="420">
</p>

# StreamISO for LG TV

An LG TV (webOS) app for [StreamISO](https://github.com/getstreamiso/streamiso), the self-hosted library that plays your
DVD images and audio CD images with their real menus. It has its own screens and controls, made for the remote. You need a
running StreamISO server. To learn more about StreamISO itself, see [its repository](https://github.com/getstreamiso/streamiso).

It is a port of [StreamISO for Samsung TV](https://github.com/getstreamiso/streamiso-tizen), with the same screens and keys.

> **Vibe coded:** written with an AI assistant ([Claude](https://claude.ai)) and tested by the author.
> **Early prototype:** tried on one TV, a 24TL520S (webOS 3.x), which plays discs with the plain video.

| | |
|---|---|
| ![Catalog](docs/screenshots/catalog.jpg) | ![DVD controls](docs/screenshots/dvd-bar.jpg) |

## Which TVs

LG TVs with webOS that can run LG's **Developer Mode** app. The code is plain ES5, and the video route is chosen by
what the TV's engine can do, not by the model:

| webOS | Model years | Engine | Video route | Status |
|---|---|---|---|---|
| 3.x | 2016–2017, and LG's monitor TVs such as the 24TL520S | Chrome 38 | Plain video (HLS), about 5 s late | Tested with the earlier player (Neko), whose DTLS 1.2 this WebRTC (DTLS 1.0 only) could not reach; not yet with the current one |
| 4.x | 2018–2019 | Chromium 53 | Stream page in an iframe, or plain video if the engine has no `RTCPeerConnection` | Not tested |
| 5.x | 2020 | Chromium 68 | Stream page in an iframe | Not tested |
| 6.x | 2021 | Chromium 79 | Stream page in an iframe | Not tested |
| 22 and later | 2022 on | Chromium 87+ | Stream page in an iframe | Not tested |

The stream page of StreamISO's player is plain ES5 and played a DVD in Chromium 69 with H.264 on a PC, close to the
engine of webOS 5.

**Settings → General → About this TV** shows the webOS version. Some TVs from other brands also run webOS ("webOS Hub");
they may not offer the Developer Mode app.

## Installing

The `.ipk` package is built by GitHub Actions. Download it from
[Releases](https://github.com/getstreamiso/streamiso-webos/releases), or from the artifacts of the latest
[Build](https://github.com/getstreamiso/streamiso-webos/actions/workflows/build.yml) run.

To put it on the TV you need a PC on the same network as the TV, with one of these:

- **Docker**, with this repository cloned: `tools\ares.cmd` (Windows) or `tools/ares.sh` runs LG's
  [webOS CLI](https://webostv.developer.lge.com/develop/tools/cli-installation) in a container, built the first time.
  The TV's settings and key stay in `.ares/`, which git ignores.
- [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop), a desktop app that needs nothing else, or
- the webOS CLI installed with Node (`npm install -g @webos-tools/cli`).

### 1. Set up the server

The app needs a StreamISO server with accounts (newer than 0.7): open StreamISO in a browser once to create the first
account. The TV logs in with an account, like a browser, and shows among that account's devices (Account, Devices),
where it can be logged out.

### 2. Turn on developer mode on the TV

1. Create a free account at [LG's developer site](https://webostv.developer.lge.com).
2. On the TV, install **Developer Mode** from the LG Content Store, and sign in with that account.
3. Turn on **Dev Mode Status**, let the TV restart, open **Developer Mode** again and turn on **Key Server**.
4. Note the TV's IP address and the passphrase shown in the app.

Developer mode lasts 50 hours at a time. Open the Developer Mode app and choose **Extend** before it runs out, or
run `ares-extend-dev --device tv` (with Docker, `tools\ares.cmd ares-extend-dev --device tv`). When it runs out, the
apps you installed are removed.

### 3. Install

**webOS Dev Manager:** add the TV with its IP address and passphrase, then install the `.ipk` from the **Apps** tab.

**Docker,** in PowerShell or Command Prompt, from the folder that has the `.ipk` (use `tools/ares.sh` the same way in a
Unix shell):

```powershell
# Once: add the TV (its IP address) and get its key (enter the passphrase shown on the TV)
C:\dev\streamiso-webos\tools\ares.cmd ares-setup-device -a tv -i "host=192.168.0.20" -i "port=9922" -i "username=prisoner"
C:\dev\streamiso-webos\tools\ares.cmd ares-novacom --device tv --getkey

# Each version
C:\dev\streamiso-webos\tools\ares.cmd ares-install --device tv io.github.rubinhos.streamiso_0.2.0_all.ipk
```

Give file paths relative to the current folder, with forward slashes: only that folder is visible in the container.

**webOS CLI installed with Node:** the same commands, without `tools\ares.cmd`.

### 4. Open the app

Open **StreamISO** in the TV's app list. The first screen is **Servers**:

- **On this network:** the app looks for StreamISO servers on the TV's network (port 8080) and lists them. Press OK on one
  to add it. **Search the network** looks again.
- **Add a server:** by its address, for example `192.168.0.10:8080` (the port is 8080 if you leave it out), for a server
  the search does not find (another port, another network, or its Tailscale address: see
  [Using it away from home](#using-it-away-from-home-tailscale)). A server has one address.

Then log in to the server, in one of two ways:

- **With a code:** the TV shows a 6-digit code. On a phone or computer, open StreamISO, go to **Account**, **Quick
  Connect**, and type it (or open the address the TV shows). The TV logs in as you. No typing with the remote.
- **With your password:** your StreamISO name and password (or your Jellyfin ones, when the server lets Jellyfin
  accounts in). Press OK on a field to type.

The TV remembers the server and the login, and opens that server's library by itself the next time. **Switch server**,
at the top of the library, goes back to the servers: to open another one, add one, change a server's address
(**Edit**), or **Remove** it (which also logs the TV out of it). Each server shows whether it answers and who is logged
in there.

The library works as StreamISO's web page does: a tab for your favorites and one for each library your account sees,
the collections (the films of a story) as wide cards above everything else, each opening a page with its films, and OK on a disc opens its page, with its backdrop, details (with the IMDb, Rotten Tomatoes and Metacritic ratings when the server has an OMDb key), **Play** (or **Continue** and **Start over**), **Watched**
and **Favorite**, and below them the episodes, chapters (with their stills), extras, tracks, the menu, audio and
subtitle languages, cast and technical details. OK on a chapter, an episode, an extra or a CD's track plays from there,
and on a person opens their page with the discs they are in. On a CD, OK on the artist, the year or a genre opens that
page: the artist's picture and story (from MusicBrainz and Wikipedia) and their albums, the CDs of the decade, or the
discs of the genre. **Mix** there plays their tracks shuffled, and **Radio** goes on to CDs alike in genre and years.
While a CD plays, **Lyrics** shows the words of the track (from LRCLIB) in the place of the tracks, the line being sung
lit when they are timed. Back returns to the library, and leaving a disc returns to
its page.

While a disc opens, the TV shows its cover, its name and where the opening is: **Opening the disc**, then
**Connecting the video**.

If the video stops while a disc plays (the network or the server), the app opens the stream again by itself, without
reopening the disc. If it keeps stopping, it says so and offers to try again.

The app speaks Portuguese on a TV set to Portuguese, and English otherwise.

## Using it away from home (Tailscale)

Do not open StreamISO's ports on your router. To reach the server from another place, use
[Tailscale](https://tailscale.com), a private VPN between your own devices, set up on the server as the
[StreamISO README](https://github.com/getstreamiso/streamiso#watching-from-another-network-tailscale) describes (Tailscale
on the server, and its Tailscale IP added to `SERVER_IP`).

LG TVs have no Tailscale app, so a TV can only use it through a device on its own network that does: a router with
Tailscale (OpenWrt, GL.iNet and some others offer it), or a PC or Raspberry Pi set up as a
[subnet router](https://tailscale.com/kb/1019/subnets) for that network, with the TV's network sending the
`100.64.0.0/10` range to it. Then, in the server's **Edit**, type the server's Tailscale address
(`100.101.102.103:8080`) as its address: it answers at home too, through the same device.

A TV that stays at home does not need any of this: the home address is enough.

## Releases

Raise the version in `app/appinfo.json` and `app/js/util.js` with a pull request. Once it is merged, a draft with the
changes appears in the repository's Releases. Publishing it makes the tag: GitHub Actions runs the tests, builds the
`.ipk` and attaches it to the release. [RELEASING.md](https://github.com/getstreamiso/.github/blob/master/RELEASING.md)
has the whole of it.

## Development

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the remote's keys, running the app on a PC, the tests and what still
needs checking on a TV.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE). "StreamISO" is not affiliated with Stremio or with LG Electronics.
