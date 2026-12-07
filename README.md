<!-- Made by BUSY Bar Emulator from catalog.json. Edit it freely: once you change it, it is yours and is not made again. -->

# Status Check

Is it down, or is it me? Status Check reads the public status pages of GitHub, Cloudflare, OpenAI, Claude, Slack, Zoom and 35 more services, AWS, Google Cloud and Azure among them, plus your own, and shows on your BUSY Bar whether they are up. A problem shows in the service's color with how long it has lasted; the back screen lists every service for the people around you.

<img src="screenshots/front-1@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-2@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-3@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-4@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-5@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/back-1@8x.png" width="480" alt="Status Check, the back display">
<img src="screenshots/back-2@8x.png" width="480" alt="Status Check, the back display">
<img src="screenshots/back-3@8x.png" width="480" alt="Status Check, the back display">

## How to use

- **Start**: Checks every status page now
- **Wheel turn**: Goes through your services one by one
- **Wheel press**: Shows the incident title; press again to go back
- **Hold wheel press**: Picks the shown service up; turn the wheel to move it in the list, press to put it down (Back cancels). The order is kept
- **Back**: Back to the overview, or quits the app

When a service goes down or comes back while the app runs, a short banner and a sound tell you once. Choose the services, how often to check, the sound and the status light in Setup, on the BUSY Bar or in its web page.

## When a check fails, and old incidents

- If a status page does not answer, the last known status stays on screen. The app tries again after 30 seconds, then waits twice as long after each failure, up to 30 minutes; a success brings it back to the regular interval.
- A status not confirmed for 15 minutes, or for three checks if you check less often, is old: it is dimmed on the front, the back screen shows "old" and how long ago it was read, and its detail starts with "Last answer 25m ago".
- The last statuses are kept on the BUSY Bar (in the app's `localStorage`, a few KB at most, saved when a status changes and otherwise at most every 10 minutes) and shown at once on the next launch, dimmed if they are old by then. A change between two launches makes no banner or sound.
- A minor incident open for more than 3 days is long-running: the service counts as up, shows "Up, known 26d", and the incident stays in its detail. Major and critical incidents always count. For AWS, Google Cloud and Azure, whose events are about one region or product, an event of any level that has lasted more than 3 days is long-running.
- AWS, Google Cloud and Azure are off by default and read at most every 5 minutes, whatever "Check every" says: the AWS and Google Cloud feeds are 200–300 KB. The app reads them as a stream and keeps only a few fields of each event, so they do not strain the BUSY Bar's memory.

## Settings

Change them in the BUSY Bar's local web interface.

- **Check every**: How often the status pages are read. Default: 2 minutes.
- **Sound on outage**: A short sound when a service goes down, and another when it is back up. Default: on.
- **Blink status light**: Blink the status light red when a service goes down, green when it is back. Default: off.
- **Code and hosting**
- **Cloud**: Public feeds of the cloud providers. They are big, so the BUSY Bar reads them at most every 5 minutes.
- **AI**
- **Work tools**
- **More services**
- **Your own status page**: Any status page made with Atlassian Statuspage or incident.io, such as your company's.

## Build and install

```sh
npm ci
npm test              # the parsers and rules, on Node 24, with recorded answers in tests/fixtures
npm run build         # dist/io.github.jacks0n23.statuscheck.tgz
npm run app:install   # on a BUSY Bar connected over USB
```

Or open the folder in BUSY Bar Emulator and press Refresh.

Made for [BUSY Bar](https://busy.app).
