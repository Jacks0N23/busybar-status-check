**Is it down, or is it me?** Status Check reads the public status pages of the services you work with and tells you at a glance.

Your build fails, Claude stops answering, a deploy hangs, a call drops. Before you restart the router or dig through your own code, look at the BUSY Bar: if GitHub, Cloudflare or OpenAI has an incident, it is already there, in that service's color, with how long it has lasted.

## What you see

- **All good**: a green check and how many services are up.
- **A problem**: the service in its brand color, Degraded, Outage or Down, and for how long. With several problems, the worst comes first and the others follow every few seconds.
- **The incident**: press OK and the title from the status page scrolls by, with the parts it affects, such as "API, Webhooks: Elevated error rates".
- **Your order**: hold OK to pick a service up, turn the wheel to move it, press to put it down. The list keeps your order.
- **The back screen** lists every service for the people around you, problems on top, so the team stops asking "is it just me?".
- When a service goes down or comes back while you work, a short banner and a sound tell you once. The status light can blink too, if you turn it on.
- Planned maintenance is shown with a clock and does not count as a problem.

## Calm when the network is not

- **One failed check changes nothing.** The last known status stays, and the app tries again after 30 seconds, then waits twice as long each time, up to 30 minutes.
- **Old news looks old.** A status not confirmed for 15 minutes is dimmed, and the back screen says how old it is: "old, 25m".
- **No blank start.** The next launch shows the last statuses at once while it checks again.
- **No yellow for weeks.** A minor incident open for more than 3 days (Cloudflare has kept one about a Workers feature open for weeks) no longer counts: the service shows "Up, known 26d", and the incident is one press of OK away.

## 41 services, 8 on from the start

- **Code and hosting:** GitHub, Cloudflare, Vercel, Netlify, npm, Docker, DigitalOcean, Supabase, Fly.io, Render, Sentry, Bitbucket
- **Cloud:** AWS, Google Cloud, Azure, off until you turn them on and checked at most every 5 minutes. A regional event older than 3 days shows as known, not as an outage.
- **AI:** OpenAI, Claude, Mistral, Perplexity, Replit
- **Work tools:** Slack, Zoom, Discord, Notion, Linear, Figma, Jira, Confluence, Trello, Asana, Airtable, Miro, Canva, Dropbox, 1Password, Postman
- **More:** Reddit, Twitch, Shopify, Twilio, Cloudinary
- **Your own:** any status page made with Atlassian Statuspage or incident.io, such as your company's.

GitHub, Cloudflare, Vercel, npm, OpenAI, Claude, Slack and Zoom are on from the start. Turn services on and off in Setup, on the BUSY Bar or in its web page.

## Why on your desk

- We now rely on dozens of services at once, and they share a few clouds. On 20 October 2025 one AWS region went down and took thousands of apps with it: Downdetector counted more than 17 million reports (Ookla). Cloudflare called its outage of 18 November 2025 its worst since 2019.
- Half of professional developers use AI tools every day (Stack Overflow Developer Survey 2025), and AI services post incidents several times a week. When your assistant is slow, the answer is often on its status page.
- Status pages and outage trackers live in browser tabs nobody keeps open. The BUSY Bar is already in your line of sight.

## Settings

- **Check every** 1, 2, 5 or 10 minutes (2 by default).
- **Sound on outage**: on by default.
- **Blink status light**: off by default.
- **Your own status page**: a name of up to 12 letters and its address, such as https://status.example.com

## Privacy

The app reads only the public status pages of the services you turn on, straight from the BUSY Bar, with no server of its own in between and no account. It sends nothing about you.
