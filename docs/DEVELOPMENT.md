# Development

The app is plain HTML, CSS and JavaScript in `app/`, with no framework and no build step. It has no dependencies at run time.
Keep it to plain ES5 and to CSS that old Chromium engines understand. webOS 3 runs apps on Chrome 38 (2014), so
`js/compat.js`, loaded first, adds what it lacks and the app uses: `Element.closest`, `fetch` and `AbortController`.
Covers load on scroll there, without `IntersectionObserver`, and the CSS animation needs its `-webkit-` form.
webOS 4 runs apps on Chromium 53, webOS 5 on Chromium 68.

`appinfo.json` asks for a 1280x720 window, and the layout, drawn for 1920x1080, is scaled down to it. With the
default 1920x1080 window, a TV with a 1366x768 panel (24TL520S) drew only 1366x768 of it, the top left 71% of the
screen, and left the rest black. Check the fit with a photo of the screen: `outerWidth` and DevTools screenshots
did not match what that TV showed.

To look at the app on the TV, run `ares-inspect --device tv --app io.github.rubinhos.streamiso --host-port 9998` in the
CLI image with `-p 9998:9998`: the TV's DevTools protocol is then at `http://localhost:9998/json`.
GitHub Actions checks that the JavaScript parses as ES5, runs the tests in a headless Chrome and builds the `.ipk`.

## Run it on a PC

The simulated server uses only Python's standard library. All its titles and covers are invented.

```sh
python tools/mock_server.py
# or
docker run --rm -p 8090:8090 -p 8091:8091 -v "$PWD:/repo:ro" python:3.12-slim python /repo/tools/mock_server.py
```

- **App:** <http://localhost:8090/app/>, with `localhost:8090` as the server's address. Log in as `Ana` with the password
  `secret`, or with the code: `curl -X POST localhost:8090/_mock/quick-connect` stands for someone typing it on a phone.
  A PC cannot tell the app its network address, so the search finds nothing there; the tests stand in a TV's address.
- **Tests:** <http://localhost:8090/tests/>. They press keys in the real app, and check the focus and the commands sent.

## Words

Every word the app shows is in `app/js/i18n.js`, in English and in Portuguese (Brazil), under the same keys: `S.t("key")`
in the code, `data-t` (the text) and `data-t-label` (the button's name) in `index.html`. The TV's language picks one;
`localStorage["streamiso.lang"] = "pt-BR"` tries the other on a PC. The server's errors are translated by their `code`
(`err.<code>`), and a code the app does not know shows the server's English words. A test checks that both languages
have every key.

## Servers and logins

The app keeps the servers it knows in `localStorage["streamiso.servers"]`: for each, the id and name `GET /api/info` gives,
its address, and the login (`token`, sent as `Authorization: Bearer`). The one in use
is `streamiso.current`, and opens by itself the next time. A `401` while the library loads means the login ended (the
TV was logged out from the account page): the app forgets the token and shows the login again.

A TV app cannot send UDP, so it cannot ask StreamISO's discovery port. **Search the network** asks the 254 addresses of
the TV's network (from `webapis.network.getIp()`) for `GET /api/info` on port 8080, 32 at a time with 1.5 seconds each
(about 12 seconds at most), and lists each server once, by its id. Covers carry the media token of the last library
(`?t=`), as `<img>` sends no header.

## The remote

| Where | Arrows and OK | Back |
|---|---|---|
| Catalog | Move; OK on a tab shows that library, on a disc opens its page, on one of Watching now joins its session | Go up to the bar, on the tab shown; Down returns to the card |
| The catalog's bar | Move; OK chooses | Leave the app |
| A season open in the grid | Move and open | Close the season (the focus back on its card) |
| A disc's page | Move along the buttons and rows; OK plays (a chapter, an episode, an extra, a CD's track), marks, chooses a language or opens a person, or a CD's artist, decade, genre or another CD of the artist | Return to where it was opened from (the library, another page) |
| A person's page | Move along their discs; OK opens one's page | Return to the disc's page it was opened from |
| A collection's page | Move along its films; OK opens one's page | Return to the library (the focus back on its card) |
| An artist's, a decade's or a genre's page | OK on Mix or Radio plays it, on a disc opens its page | Return to the CD's page it was opened from |
| Servers | Move and open | Return to the library, or leave the app when no server is open |
| A server's form, the login | Move, OK to type | Return to the servers |
| DVD menu, bar closed | Go to the disc's menu | Open the bar |
| DVD film, bar closed | Up, Down and OK open the bar. Left and Right go to the disc | Return: the menu of what is playing |
| DVD, bar open | Move between the controls | Close the bar |
| Blu-ray, bar closed | Go to the disc (its menu, or its pop-up menu over the film) | Open the bar |
| CD | Up and Down move through the tracks; Left or Right goes to the controls at once, and Up from their progress line to the track playing | Return to the page it was played from |
| A CD's lyrics | Up and Down scroll words without times, then leave for the controls; OK pauses | Return to the page it was played from |

- The discs of a TV season (`Show S02 D1`, or a season set in StreamISO's editor) form one card, as on StreamISO's web
  page. OK opens the season's discs right after its card, in disc order, and the cards after it move on; OK on its card
  again, or Back, closes them. Back from a disc's page returns to its season, still open.
- The tabs are the favorites, then the libraries the account sees, from `/api/discs` (`libraries`, and each disc's
  `libraries`). The tab chosen is kept (`streamiso.tab`); a library gone gives way to the first one.
- A disc's page shows at once what the library knows of the disc, then what `GET /api/disc/<id>` adds: a CD's
  tracks, a DVD's episodes, chapters and extras, its people and its technical details. A chapter, an
  episode or an extra plays with `{ "title": n, "chapter": n }`. While chapter stills are being made, the page asks
  again every 3 seconds and they appear as they come. Down past the last row scrolls to what is below it. The play key
  plays the disc from its page. Leaving a disc (Stop, the back arrow in the bar) returns to its page. A CD's track
  opens the CD, then sends `track` once it plays. The menu, audio and subtitle languages are chosen in a list and kept
  at once (`PUT /api/disc/<id>/langs`); languages show by their names from a table in `i18n.js`, as webOS's engines have
  no `Intl.DisplayNames`. A person of the cast opens their page (`GET /api/person/<id>`), with the discs of the
  library they are in.
- The music pages (`music.js`) are an artist's (`GET /api/artist?name=`, drawn at once with their albums and filled in when
  the answer comes), a decade's and a genre's. An artist's albums are the CDs with their name, compared as the server
  does: lowered, letters and digits only. Mix and Radio (`POST /api/mix/play`) play as a playlist whose status has `mix`:
  Next and Previous then go along the mix, not the CD.
- A CD's lyrics (`lyrics.js`, `GET /api/disc/<id>/lyrics/<n>`) show when chosen in the bar, which this TV keeps
  (`streamiso.lyrics`). The status comes once a second, so the time between two of them is counted here to light the
  line on time. With plain video the sound is a few seconds late, and the lines light up that much early.
- The player has no volume buttons: the TV's remote sets the volume.
- A DVD starts with the bar closed, so it never covers the disc's own menu. Info opens it, and so do Up or Down during a
  film and Back in a menu. The bar closes by itself after 6 seconds, and then the arrows go to the disc's menu again.
- **Return** (Back during a film, or the Return button in the bar) asks StreamISO for the Root menu of the part of the
  disc that is playing, as the Menu key of a DVD remote does. The disc decides which menu that is: often the one the
  film or extra was started from, sometimes the main menu. **Disc menu** goes to the disc's main menu.
- A Blu-ray (`format: "bluray"` in the API) counts as always in a menu: the background of its menu is a long video,
  so its length says nothing. All arrows and OK go to the disc; Back or Info open the bar, and its **Disc menu** opens
  the disc's pop-up menu over the film (discs refuse their main menu during the film). After the start the loading
  screen stays up, saying why, until the disc's time moves: its Java program takes about 20 seconds to start.
- A menu is recognized by title 0, no duration, or a duration under 5 minutes. Real menus report a duration, so that alone
  is not enough. For 5 seconds after using the disc (any arrow or OK), Up, Down and OK stay with it even in what looks like a film.
- The back arrow in the bar, or Stop, leaves a DVD.
- **Watching together.** It is off when a disc opens. The bar's people button opens its panel: whoever opened the
  disc turns it on there (`PUT /api/sessions/<n>/together`); then it shows the invitation's QR code and link (the
  session's player page, for a phone or a computer), who watches, and who controls the session (everyone, or the
  people chosen one by one, `PUT /control`), and turns it off again. The QR code is drawn with
  [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT, `app/js/vendor/qrcode.js`). The library
  starts with **Watching now**: the sessions with watching together on (`GET /api/sessions`), with who watches them.
  OK on one joins its session: the TV shows it as it plays, without
  opening or starting the disc, and Stop or the bar's back arrow return to the library and leave it playing for the
  others. In any session, the chat and the reactions of the people watching (`GET /api/sessions/<n>/group`, every 2
  seconds) show over the picture, and while it is on the color keys send a reaction: red ❤️, green 😂, yellow 👏, blue 🔥 (the bar
  shows them). A command the TV may not give (its opener kept the control) shows the server's reason.
- **Progress line:** press Up from the buttons to reach it, then Left and Right to move. The jump happens when you stop
  pressing, or right away with OK. Holding the key moves faster.
- Media keys work anywhere in the player, when the remote has them.
- LG remotes send Back as 461, and Play, Pause, Stop, Rewind and Fast forward when they have those keys. They have no
  play/pause toggle and no next or previous; those stay on the bar. The newer Magic Remotes have no media keys at all.
- On a PC keyboard: Esc is Back, Space is play or pause, and S, F, R, N, P and I are stop, forward, rewind, next, previous and info.

## The video

The app picks one of two routes. **Settings** shows which one it is using, and lets you force one (Automatic,
Plain video or WebRTC).

- **Stream page in an iframe:** the page of [StreamISO's player](https://github.com/getstreamiso/streamiso-player), as
  StreamISO's `docs/API.md` describes. It is plain ES5 and makes the WebRTC connection itself: the browser sends its
  offer to the player (`POST /api/webrtc/offer`) and connects again if the connection drops. It needs H.264.
- **Plain video** (HLS in a `<video>`, played by the TV's own player) where WebRTC cannot work: no `RTCPeerConnection`,
  or an engine before Chrome 48, the first with DTLS 1.2. webOS 3 runs apps on Chrome 38, whose WebRTC failed against
  the earlier player with "unsupported protocol version". The app asks the server with `POST /api/stream/hls`, which
  starts the player's HLS output and stops it once the TV stops fetching it. The picture arrives about 5 seconds late, because the
  TV's player keeps about 2.5 seconds of buffer and cannot be told to keep less, so DVD menus answer slowly. Playing
  faster to catch up broke that player, and one continuous MPEG-TS stream stalled: HLS was the steadiest. Its
  list holds only the last 4 seconds, so a TV watching with others is never more than those 5 seconds behind them.

Until StreamISO 0.7 the player was [Neko](https://github.com/m1k1o/neko), whose page older engines could not parse, so
the app had a client of its own for Neko's protocol. The current player does not speak that protocol, and the client
was removed.

The focus stays in the app, which takes it back whenever the stream's page asks for it. DVD menu moves go to `POST /api/sessions/<id>/command`, of the session `POST /api/play/<disc>` named.

## Tested and not tested

**Tested in a headless Chrome (GitHub Actions), against the simulated server:** focus movement, the rule for each key, the opening order
(`resume_apply`, then `start`), the library's tabs, a disc's page, the errors and the first launch, a server that does not answer, logging in and reconnecting a stream that stops.

**Tested against the real player, in Chromium 69 with H.264** (Electron 4, on a PC, with the same stream page and the
same iframe code as the Samsung app): the page connects, says `video-ready` and `audio-state` within 2 seconds, and
after `play` shows a DVD at 854x480 with sound. The plain video has not been tried with the current player on a TV.

**Not tested, because it needs a TV.** Check these on one:

1. **Video:** does a DVD play? Is the picture full size, without flicker? Do installed apps on this webOS version have
   WebRTC?
2. **Sound:** if "Press any key to turn the sound on" stays up after a key press, sound is blocked.
3. **A server's form (Edit):** which engine, video route and TV address show up?
4. **DVD menu:** do the arrows and OK work, including in the first 20 seconds, when the stream's page asks for the focus?
5. **Back:** in each row of the table above. Back in the catalog should close the app.
6. **Media keys:** which ones the remote has, and whether they work.
7. **Typing the address:** does the keyboard open with OK, and does the focus return when you finish or cancel?
8. **Screen saver:** leave a disc playing for longer than it takes to start. The app refuses it through
   `com.webos.service.tvpower`, which may not be open to apps in developer mode.
9. **Magic Remote pointer:** pointing and clicking on cards and buttons, and the arrows again after the pointer hides.
10. **Home button during a film:** it should pause. See what happens when you return.
11. **Servers:** does **Search the network** find the server (it needs the TV's address, from
    `com.webos.service.connectionmanager`)? Does the TV show under the account's devices with its model? Typing the
    password: does the password keyboard open? Do the server's form's two columns fit the screen?
12. **Reconnecting:** turn the server's network off for a moment during a film. The picture should come back without
    the disc starting over.
13. **Splashes:** the logo when the app starts (its waves move, then it fades into the first screen), and a disc's
    splash while it opens: is the blurred cover behind it smooth, or slow to draw on webOS before 5?
