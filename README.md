<!-- Made by BUSY Bar Emulator from catalog.json. Edit it freely: once you change it, it is yours and is not made again. -->

# Status Check

Is it down, or is it me? Status Check reads the public status pages of GitHub, Cloudflare, OpenAI, Claude, Slack, Zoom and 32 more services, plus your own, and shows on your BUSY Bar whether they are up. A problem shows in the service's color with how long it has lasted; the back screen lists every service for the people around you.

<img src="screenshots/front-1@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-2@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-3@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-4@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/front-5@8x.png" width="576" alt="Status Check, the front display">
<img src="screenshots/back-1@8x.png" width="480" alt="Status Check, the back display">
<img src="screenshots/back-2@8x.png" width="480" alt="Status Check, the back display">

## How to use

- **Start**: Checks every status page now
- **Wheel turn**: Goes through your services one by one
- **Wheel press**: Shows the incident title; press again to go back
- **Hold wheel press**: Picks the shown service up; turn the wheel to move it in the list, press to put it down (Back cancels). The order is kept
- **Back**: Back to the overview, or quits the app

When a service goes down or comes back while the app runs, a short banner and a sound tell you once. Choose the services, how often to check, the sound and the status light in Setup, on the BUSY Bar or in its web page.

## Settings

Change them in the BUSY Bar's local web interface.

- **Check every**: How often the status pages are read. Default: 2 minutes.
- **Sound on outage**: A short sound when a service goes down, and another when it is back up. Default: on.
- **Blink status light**: Blink the status light red when a service goes down, green when it is back. Default: off.
- **Code and hosting**
- **AI**
- **Work tools**
- **More services**
- **Your own status page**: Any status page made with Atlassian Statuspage or incident.io, such as your company's.

## Build and install

```sh
npm ci
npm run build         # dist/io.github.jacks0n23.statuscheck.tgz
npm run app:install   # on a BUSY Bar connected over USB
```

Or open the folder in BUSY Bar Emulator and press Refresh.

Made for [BUSY Bar](https://busy.app).
