# Overseer

A [Viam app](https://docs.viam.com/build-apps/hosting/overview/) for watching live camera streams from many machines at once. It was built to monitor a hackathon floor, where every team has its own robot, but it works for any location in any org you can see.

**Open it:** https://overseer_devrel.viamapplications.com

## Using it

- **Pick a location** from the dropdown at the top of the sidebar. It lists every location your Viam account can see, grouped by org. The app opens on the Sim Jam location in the hackathons org by default; you can also link straight to a location with `?location=<location-id>`.
- **Pick a machine** in the sidebar to see its cameras. Online machines are listed first, with a green dot, and the filter box narrows the list by name. The list refreshes every 30 seconds.
- **Check a camera** to start watching it. Each camera gets its own tile with a live stream.
- **Pin a tile** with 📌 to move it into a larger row at the top. Use ⛶ to fullscreen a single stream and ✕ to stop watching it.
- **Hide the sidebar** with « to give the streams the whole window, and bring it back with ».

The app remembers what you're watching and which tiles are pinned, separately for each location, as well as whether the sidebar is hidden. All of it is stored in your browser.

Streams recover on their own. If a machine's connection drops, its tiles show "Reconnecting…" and pick up the new stream when it comes back. If the reconnect fails, the tiles retry once the machine shows as online again, or you can click the status line to retry immediately.

You only see machines and cameras your own Viam account has access to: the app signs in as you.

## How it works

The app is a multi-machine Viam app: plain JavaScript built with Vite, using the [Viam TypeScript SDK](https://ts.viam.dev). It reads machines and locations through the Viam app API and opens a WebRTC connection to each machine you're watching, which is closed again when you stop watching all of its cameras.

| File | What it holds |
| --- | --- |
| `index.html`, `style.css` | Page layout and styles |
| `main.js` | Everything else: locations, machine list, connections, stream tiles |
| `auth.js` | Reads the Viam credentials the hosting page provides |
| `module.go`, `cmd/` | The Go module that packages the built app (`dist/`) for the Viam registry |

## Development

You need Node.js, Go and the [Viam CLI](https://docs.viam.com/dev/tools/cli/), signed in with `viam login`.

```sh
npm ci
npm run dev                # Vite dev server, usually on http://localhost:5173
```

In a second terminal, run the Viam proxy, which signs the app in with your account:

```sh
viam module local-app-testing --app-url=http://localhost:5173
```

Then open http://localhost:8012/start.

## Releasing

```sh
make setup                 # first time only: npm ci plus Go dependencies
make                       # builds dist/ and module.tar.gz
viam module upload --upload=./module.tar.gz --platform=darwin/arm64 --version=<x.y.z>
```

Use the `--platform` that matches the machine you built on (for example `linux/amd64`). The version must be new valid semver. After an upload, hard-refresh the app (Cmd+Shift+R or Ctrl+Shift+R) to get the new version.
