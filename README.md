# Convene

**An interactive virtual meeting platform and data visualization system.**

Convene is a working video-meeting app in the style of Google Meet. It adds three things on top of ordinary video calls:

1. **A virtual conference table.** Every participant's background is removed on their own device, and they are seated around one shared 3D table.
2. **AI eye contact.** Each person's gaze is gently redirected toward the camera, in real time and in the browser.
3. **Collaborative Data Studio.** Import CSV, Excel or JSON files, clean them, and build interactive dashboards that stay in sync for everyone in the meeting.

```
client/   React 19 + Vite single-page app (WebRTC, MediaPipe, WebGL2, Three.js, ECharts)
server/   Node.js API + Socket.IO signaling server (Express 5, SQLite, JWT)
scripts/  cross-platform dev/HTTPS runner
```

---

## Quick start

You need **Node.js 22.5 or newer**, because the server uses the built-in `node:sqlite` module.

```powershell
npm run setup      # installs server + client and downloads the AI models (~4 MB)
npm run build      # builds the web app into client/dist
npm start          # serves app + API on http://localhost:4000
```

Open http://localhost:4000, create an account, and click **New meeting → Start an instant meeting**. To join as someone else, open the invite link in a second browser profile or on another device.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with auto-restart on :4000, plus the Vite dev server with hot reload on :5173 (it proxies `/api` and `/socket.io`) |
| `npm run start:https` | Production server over HTTPS with a self-signed certificate. Browsers only grant camera access on `localhost` or HTTPS, so use this to join from phones or laptops on your LAN. |
| `npm test` | End-to-end server test covering auth, meeting creation, lobby, signaling relay, chat, dashboard sync and host controls |

### Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP(S) port |
| `HTTPS` | off | `1` serves HTTPS with a generated self-signed certificate |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | — | TURN relay, needed for strict corporate or mobile NATs |
| `ICE_SERVERS` | Google STUN | Full JSON `RTCIceServer[]`; overrides the variable above |
| `MAX_PARTICIPANTS` | `50` | Per-meeting cap |
| `MAX_DATASET_BYTES` | 8 MB | Largest dataset that can be shared into a meeting |
| `JWT_SECRET` | random, persisted in `server/data` | Token signing key |
| `DATA_DIR` | `server/data` | SQLite database location |

### Put it on the internet

Convene is one Node process: it serves the web app, the API, real-time signaling and the SQLite database. Video and audio go directly between browsers. To let people outside your network join, you need three things:

1. **A public HTTPS address.** Browsers only allow the camera on HTTPS.
2. **A persistent disk** for `DATA_DIR`, so accounts, meetings and history survive restarts.
3. **A TURN relay** (recommended). STUN alone connects most home networks. Strict corporate, school and mobile networks need a TURN server, such as a hosted TURN service or self-hosted coturn. Set `TURN_URL`, `TURN_USERNAME` and `TURN_CREDENTIAL`.

| Option | Cost | Good for |
| --- | --- | --- |
| **Quick tunnel from your PC:** double-click `Share Convene.cmd` (needs `cloudflared`) | Free, no account | Trying it with friends tonight. The address changes each time, and your PC must stay on. |
| **Render, free plan:** push this folder to GitHub, then New → Blueprint (uses `render.yaml`) | Free | A permanent address without your PC. It sleeps after 15 idle minutes, wakes in about a minute, and loses accounts and history when it sleeps. |
| **Render, paid plan:** same, with a disk (see the comments in `render.yaml`) | Monthly fee | Always on, and keeps its data |
| **Any Docker host** (Fly.io, Railway, a VPS): `docker build -t convene .` then `docker run -p 4000:4000 -v convene-data:/data convene` behind HTTPS | Varies | Full control |

The `Dockerfile` builds the client and runs the server with `DATA_DIR=/data`. Mount a volume there.

---

## Feature tour (mapped to the brief)

### 1. Meetings (Google Meet–style)

- **Create and join:**
  - Signed-in users create instant or scheduled meetings with readable codes (`abc-defg-hij`).
  - Anyone can join by pasting a code or a full link.
  - Guests get a name-only guest token.
- **Pre-join "green room":**
  - Camera preview with a mic level meter, and device pickers for camera, microphone and speaker.
  - Background effects and choice of starting layout (grid or conference table).
  - Shows who is already in the call.
- **Audio and video:**
  - Mic and camera toggles. Turning the camera off releases the device, so its light turns off.
  - Voice-activity detection drives the speaking indicators.
  - Live device switching mid-call.
- **Screen sharing:** a whole screen, a window or a browser tab, with tab audio where the browser supports it. A presenter spotlight layout appears automatically.
- **Participants:**
  - Live list with mic, camera, hand-raise, speaking and connection-quality status, plus search.
  - Reactions, raise hand, and chat with unread badges.
- **Host controls:**
  - Waiting room (admit, deny, admit all) and lock meeting.
  - Mute one participant or everyone, lower hands, remove a participant (they cannot rejoin), and promote co-hosts.
  - Approval-required setting and end meeting for all.
  - Removal and admission are enforced **on the server**. A client cannot skip the lobby.
- **Invite links:** copy link, copy full invitation, and native share sheet on mobile.
- **History:**
  - Every meeting records attendance and talk time.
  - `/history/:code` shows a talk-time chart, attendance table, chat transcript and a CSV export.

### 2. Virtual conference table

- Each participant sends a **second, background-free video track**, and the table renders that track. The track is packed as `[colour | alpha]` side by side, so transparency survives normal video codecs.
- Segmentation uses MediaPipe Selfie Segmenter on the sender's GPU. Temporal mask smoothing, light-wrap and edge feathering avoid the usual "cardboard cut-out" halo.
- Auto-framing uses the face box, so everyone appears at a consistent size no matter how close they sit to their camera.
- The **Three.js scene** has:
  - Seats arranged on an elliptical arc that re-flow and animate as people join and leave, with a second row for more than 12 people.
  - Name plates on the table that glow for the active speaker, plus a spotlight and optional camera drift that follow the speaker.
  - A wall display showing the current screen share.
  - Switchable room backdrops (boardroom, skyline, atrium, library, studio, aurora) and table finishes (walnut, oak, marble, graphite).
  - A **Snapshot** button that saves a picture of the room.
- People with their camera off appear as an illustrated avatar seat.

### 3. AI eye contact (gaze correction)

- MediaPipe Face Landmarker tracks 478 landmarks, including the irises. A `GazeAnalyzer` smooths them with One-Euro filters and estimates where each iris is relative to its eye corners.
- A WebGL2 shader **warps only the iris and sclera region**. It moves the iris toward the point that reads as "looking into the lens", with a feathered falloff so lids and skin are untouched.
- Safety gates fade the effect out during blinks, strong head turns, or when you are clearly looking away on purpose, such as at notes. That keeps it from looking uncanny.
- Optional **calibration**: look at the camera for two seconds and Convene learns your neutral gaze. Strength is adjustable, and a debug overlay shows the landmarks and warp field.
- Everything runs on-device in real time. No video leaves the browser except the WebRTC stream itself.

### 4. Multiple users and scale

- **WebRTC full mesh** with five fixed transceivers per peer connection: audio, camera, cutout, screen and screen-audio. Every later change (mute, switch camera, share screen) uses `replaceTrack`, so there is **no renegotiation** and no glare.
- **Receiver-driven quality:**
  - Each viewer tells each sender what it actually needs: high, mid, low or off, per track.
  - A thumbnail on page 3 of the grid costs almost nothing, and an off-screen person costs nothing.
  - Senders split a fixed upload budget across peers with `RTCRtpSender.setParameters`.
- Grid pagination swaps the active speaker onto the current page. Connection stats (RTT, bitrate, fps, packet loss) feed per-tile quality badges. ICE restarts handle network changes, and the client reconnects with state recovery.
- **Test participants:** More options → *Add test participants* adds up to 12 simulated people, each with an animated video and a cut-out. They join through the real server with real WebRTC connections, so you can demo and test the table, grid and host controls alone. You can also open `/bot/<code>?name=Alex` in other tabs or machines.
- *Honest limit:* a mesh is ideal up to about 8–12 people with video. The signaling, receiver preferences and layouts are designed so that an SFU such as mediasoup or LiveKit can replace the mesh for 50+ participants without UI changes.

### 5. Data Studio (visualization module)

Open it from the meeting toolbar (chart icon, bottom right) or stand-alone at `/studio`.

- **Import:**
  - CSV (with delimiter detection), Excel (`.xlsx` / `.xls` sheet picker) and JSON (arrays or nested `{data: [...]}`), using drag-and-drop, file picker or paste.
  - Four sample datasets build complete example dashboards in one click.
- **Preview and prepare:**
  - Typed preview with column selection, filters (=, ≠, >, <, contains, empty…) and sorting.
  - Per-column type override.
  - Missing *and* invalid values are counted separately. Fix them by dropping rows, or filling with mean, median, zero, mode, previous value or a constant. You can also remove duplicates, or use one-click **Auto-clean**.
  - A statistics tab shows distributions and a correlation matrix.
- **Chart types:**
  - Bar, horizontal bar, stacked, line, area, pie, donut, scatter or bubble (with regression trend line), heatmap, and **geographic world map** (country-name matching with aliases).
  - KPI cards with month-over-month change and a sparkline.
  - Data table.
  - **Real-time** charts: a simulated business feed, or live meeting telemetry such as talk time per person and network RTT.
- **Interactivity:**
  - Tooltips, zoom and pan on maps, legend toggles, and per-chart filters, aggregation (sum, average, count, min, max, median, distinct) and date bucketing.
  - Colour pickers, top-N, and sort.
  - **Click any bar, slice or country to cross-filter** every chart on that dataset. The clicked chart keeps all its categories and highlights the one you selected.
- **Comparison:** *Compare datasets* aligns two datasets on a shared key and shows the differences side by side, with absolute and percentage changes and a chart.
- **Export and share:**
  - PNG or CSV per chart.
  - A self-contained **HTML report** with all charts and data sources.
  - Dashboard JSON (re-importable).
  - Signed-in users can save dashboards to their account.

### 6. Collaborative dashboards

- In a meeting, the dashboard is **shared state on the server**. Every change (dataset, chart, filter, title) is an operation applied optimistically on the client, validated and re-broadcast by the server, and replayed in order by everyone else. The client and server share one reducer, so they can never disagree.
- **Present to everyone** makes every participant follow your dashboard. **Spotlight for everyone** zooms one chart on every screen.
- Live cursors with names, and mirrored hover highlights, show what each person is pointing at.
- People who join late receive the full current state.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (each participant)"]
    Cam[Camera / Mic] --> VP["VideoProcessor\nMediaPipe segmenter + face landmarker\nWebGL2: gaze warp, blur, bg replace, cutout"]
    VP -->|main track| Mesh
    VP -->|"[colour|alpha] cutout"| Mesh
    Screen[getDisplayMedia] --> Mesh
    Mesh["PeerMesh\n5 transceivers / peer\nreceiver-driven bitrate"] <-->|SRTP media| OtherPeers[(Other participants)]
    MC[MeetingClient\nexternal store] --> UI[React UI\nGrid · Spotlight · Table · Data Studio]
    Mesh --> UI
  end
  MC <-->|Socket.IO: signaling, presence,\nchat, host, dash ops| S
  subgraph Server["Node server"]
    S[signaling.js\nRooms · lobby · host rules\ndashboard reducer · live feed] --> DB[(SQLite\nusers · meetings · attendance\nmessages · dashboards)]
    API[REST /api\nauth · meetings · summaries · dashboards] --> DB
  end
  UI -->|HTTPS| API
```

**Key design decisions**

| Decision | Why |
| --- | --- |
| Five fixed transceivers, only `replaceTrack` afterwards | No renegotiation, so screen sharing and camera toggles are instant and there is no offer/offer glare |
| Cutout as a separate packed video track | Alpha survives H.264/VP8. Grid viewers don't pay for it, because receivers set it to `off` unless they are in table view. |
| All AI on the sender's device | Privacy (no server-side video), and the work scales with the number of senders rather than viewers |
| Dashboard as an operation log with a shared reducer | Deterministic convergence, cheap updates, late-joiner sync |
| `node:sqlite` | No native build step: `npm install` works on any OS |
| Worker-driven frame ticker | Effects keep running when the tab is in the background, where browsers throttle `requestAnimationFrame` |

**Source map**

```
server/src/
  index.js            Express app, security headers, static SPA, optional HTTPS
  auth.js             register / login / guest tokens (bcrypt + JWT)
  routes.js           meetings, summaries, saved dashboards
  db.js               SQLite schema + prepared statements
  realtime/rooms.js   Room model: peers, lobby, roles, dashboard state, live feed
  realtime/signaling.js  all Socket.IO events and permission checks
client/src/
  rtc/MeetingClient.js   meeting state machine + actions (external store for React)
  rtc/PeerMesh.js        WebRTC mesh, receiver prefs, bitrate allocation, stats
  media/MediaEngine.js   devices, mic VAD, screen share, effect wiring
  media/VideoProcessor.js + glPipeline.js + gaze.js   AI video pipeline
  media/synthetic.js     simulated participants for testing / demos
  table/TableScene.js    Three.js conference room
  data/*                 parsing, transforms, chart option builders, shared reducer
  components/meeting/*   pre-join, stages, panels, effects, controls
  components/data/*      Data Studio, chart widget, editor, dataset tools
```

**Security notes:**
- Passwords are hashed with bcrypt.
- Sockets authenticate with a JWT in the handshake.
- Signaling is relayed only between members of the same room.
- Every host action is checked against the caller's role on the server.
- Lobby admission and removal are tracked server-side.
- Reactions are whitelisted, chat and datasets are size-capped, and the app sends a strict `Permissions-Policy` and security headers.

---

## Demo script (about 5 minutes)

1. **Home:** create an account, then click **New meeting → Start an instant meeting**.
2. **Pre-join:** show the mic meter, then open **Effects**: blur, then the *Skyline* background, then turn on **Eye contact** with the debug overlay. Choose *Conference table* and join.
3. **Scale:** go to More options → **Add test participants** → 6. Six people join over real WebRTC. Show the grid, pagination, connection badges and the active-speaker ring.
4. **Table:** click the conference-table button in the controls bar. People are seated around the table. Change the room and the wood finish, toggle *Follow speaker*, and take a **Snapshot**.
5. **Share screen:** share a tab. It appears on the wall display in the 3D room, and as a spotlight in grid view.
6. **Host controls:** turn on *Require approval*, open the invite link in a private window, and admit from the People panel. Mute, lower a hand, then remove someone.
7. **Data:** open **Data Studio** from the controls bar, then load *World indicators*. Click a country on the map to cross-filter. **Present to everyone**, add a **real-time talk-time chart**, then export the **HTML report**.
8. **Import:** paste a CSV with gaps, open the **Clean** tab, run **Auto-clean**, use *Chart selected columns*, then **Compare datasets**.
9. **After the call:** History → *Summary* shows talk-time distribution, attendance and the chat transcript, with a CSV export.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+D` | Toggle microphone |
| `Ctrl+E` | Toggle camera |
| `Ctrl+Alt+H` | Raise or lower hand |
| `Ctrl+Alt+C` | Open chat |

---

## Browser support

The app is built for current Chrome, Edge and Firefox, and Safari 17+.
- The AI effects need WebGL2. Without it, the app falls back to plain video and shows a notice.
- Tab-audio sharing is Chromium-only.
- If a camera or mic is blocked or missing, the app shows a clear message and the user can still join with avatar seats.
