/**
 * The services the app can watch. Every one publishes a public status page that answers without a redirect:
 * Atlassian Statuspage (and incident.io pages that keep its API) at `<base>/api/v2/status.json`, Slack's own API, or
 * the public feeds of AWS, Google Cloud and Azure.
 *
 * Colors are the services' brand colors, brightened where the original is too dark to read on the LED matrix.
 */

export type Kind = "statuspage" | "slack" | "aws" | "gcp" | "azure";

export interface Service {
  /** Settings field id: lower-case letters, digits and `_`. */
  readonly id: string;
  /** Name on the screens: ASCII, short enough for the front display. */
  readonly name: string;
  /** Brand color, #RRGGBBAA. */
  readonly color: string;
  /** Base address of the status page, https, no trailing slash; for AWS, Google Cloud and Azure the feed itself. */
  readonly base: string;
  readonly kind: Kind;
}

/** Settings group id → the services listed in it, in the order of the settings page. */
export const GROUPS: Record<string, readonly Service[]> = {
  code: [
    { id: "github", name: "GitHub", color: "#FFFFFFFF", base: "https://www.githubstatus.com", kind: "statuspage" },
    { id: "cloudflare", name: "Cloudflare", color: "#F6821FFF", base: "https://www.cloudflarestatus.com", kind: "statuspage" },
    { id: "vercel", name: "Vercel", color: "#FFFFFFFF", base: "https://www.vercel-status.com", kind: "statuspage" },
    { id: "netlify", name: "Netlify", color: "#32E6E2FF", base: "https://www.netlifystatus.com", kind: "statuspage" },
    { id: "npm", name: "npm", color: "#E8474AFF", base: "https://status.npmjs.org", kind: "statuspage" },
    { id: "docker", name: "Docker", color: "#2496EDFF", base: "https://www.dockerstatus.com", kind: "statuspage" },
    { id: "digitalocean", name: "DigitalOcean", color: "#3D8BFFFF", base: "https://status.digitalocean.com", kind: "statuspage" },
    { id: "supabase", name: "Supabase", color: "#3ECF8EFF", base: "https://status.supabase.com", kind: "statuspage" },
    { id: "flyio", name: "Fly.io", color: "#A78BFAFF", base: "https://status.flyio.net", kind: "statuspage" },
    { id: "render", name: "Render", color: "#B57BFFFF", base: "https://status.render.com", kind: "statuspage" },
    { id: "sentry", name: "Sentry", color: "#B48AE0FF", base: "https://status.sentry.io", kind: "statuspage" },
    { id: "bitbucket", name: "Bitbucket", color: "#4C9AFFFF", base: "https://bitbucket.status.atlassian.com", kind: "statuspage" },
  ],
  cloud: [
    { id: "aws", name: "AWS", color: "#FF9900FF", base: "https://health.aws.amazon.com/public/currentevents", kind: "aws" },
    { id: "gcp", name: "Google Cloud", color: "#5B9BFFFF", base: "https://status.cloud.google.com/incidents.json", kind: "gcp" },
    { id: "azure", name: "Azure", color: "#3AA0F3FF", base: "https://azure.status.microsoft/en-us/status/feed/", kind: "azure" },
  ],
  ai: [
    { id: "openai", name: "OpenAI", color: "#FFFFFFFF", base: "https://status.openai.com", kind: "statuspage" },
    { id: "claude", name: "Claude", color: "#E0896AFF", base: "https://status.claude.com", kind: "statuspage" },
    { id: "mistral", name: "Mistral", color: "#FA7A35FF", base: "https://status.mistral.ai", kind: "statuspage" },
    { id: "perplexity", name: "Perplexity", color: "#20B8CDFF", base: "https://status.perplexity.com", kind: "statuspage" },
    { id: "replit", name: "Replit", color: "#F5853AFF", base: "https://status.replit.com", kind: "statuspage" },
  ],
  work: [
    { id: "slack", name: "Slack", color: "#ECB22EFF", base: "https://slack-status.com", kind: "slack" },
    { id: "zoom", name: "Zoom", color: "#4C9DFFFF", base: "https://www.zoomstatus.com", kind: "statuspage" },
    { id: "discord", name: "Discord", color: "#7983F5FF", base: "https://discordstatus.com", kind: "statuspage" },
    { id: "notion", name: "Notion", color: "#FFFFFFFF", base: "https://www.notion-status.com", kind: "statuspage" },
    { id: "linear", name: "Linear", color: "#8A93F0FF", base: "https://linearstatus.com", kind: "statuspage" },
    { id: "figma", name: "Figma", color: "#B47CFFFF", base: "https://status.figma.com", kind: "statuspage" },
    { id: "jira", name: "Jira", color: "#4C9AFFFF", base: "https://jira-software.status.atlassian.com", kind: "statuspage" },
    { id: "confluence", name: "Confluence", color: "#4C9AFFFF", base: "https://confluence.status.atlassian.com", kind: "statuspage" },
    { id: "trello", name: "Trello", color: "#4BA3E3FF", base: "https://trello.status.atlassian.com", kind: "statuspage" },
    { id: "asana", name: "Asana", color: "#F38A8AFF", base: "https://status.asana.com", kind: "statuspage" },
    { id: "airtable", name: "Airtable", color: "#FCB400FF", base: "https://status.airtable.com", kind: "statuspage" },
    { id: "miro", name: "Miro", color: "#FFD02FFF", base: "https://status.miro.com", kind: "statuspage" },
    { id: "canva", name: "Canva", color: "#00C4CCFF", base: "https://www.canvastatus.com", kind: "statuspage" },
    { id: "dropbox", name: "Dropbox", color: "#3D8BFFFF", base: "https://status.dropbox.com", kind: "statuspage" },
    { id: "onepassword", name: "1Password", color: "#3D8EF0FF", base: "https://status.1password.com", kind: "statuspage" },
    { id: "postman", name: "Postman", color: "#FF6C37FF", base: "https://status.postman.com", kind: "statuspage" },
  ],
  more: [
    { id: "reddit", name: "Reddit", color: "#FF5700FF", base: "https://www.redditstatus.com", kind: "statuspage" },
    { id: "twitch", name: "Twitch", color: "#A970FFFF", base: "https://status.twitch.com", kind: "statuspage" },
    { id: "shopify", name: "Shopify", color: "#95BF47FF", base: "https://www.shopifystatus.com", kind: "statuspage" },
    { id: "twilio", name: "Twilio", color: "#F5566BFF", base: "https://status.twilio.com", kind: "statuspage" },
    { id: "cloudinary", name: "Cloudinary", color: "#7086E8FF", base: "https://status.cloudinary.com", kind: "statuspage" },
  ],
};

/** Watched when nothing is saved yet: the defaults of src/appmeta/settings.json. */
export const DEFAULT_IDS: readonly string[] = [
  "github",
  "cloudflare",
  "vercel",
  "npm",
  "openai",
  "claude",
  "slack",
  "zoom",
];

/**
 * The cloud feeds are big (AWS and Google Cloud answer with about 300 KB, where a status page answers with a few
 * hundred bytes), so they are read no more often than this, whatever the person chose.
 */
export const FEED_MIN_INTERVAL_MS = 5 * 60_000;

/** How often a service is read when the person chose to check every `intervalMs`. */
export function intervalFor(service: Service, intervalMs: number): number {
  return service.kind === "aws" || service.kind === "gcp" || service.kind === "azure"
    ? Math.max(intervalMs, FEED_MIN_INTERVAL_MS)
    : intervalMs;
}

/** The id of the person's own status page. */
export const CUSTOM_ID = "custom";
