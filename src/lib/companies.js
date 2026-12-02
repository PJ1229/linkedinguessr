// Real company / institution names that must never appear as an orgType or in a clue title.
// Not exhaustive; the validator also flags capitalised brand-like tokens for review.
export const BANNED_ORG_NAMES = [
  "google", "alphabet", "apple", "meta", "facebook", "instagram", "whatsapp", "amazon", "aws", "microsoft", "netflix",
  "tesla", "spacex", "nvidia", "intel", "amd", "qualcomm", "ibm", "oracle", "salesforce", "adobe", "uber", "lyft",
  "airbnb", "stripe", "openai", "anthropic", "xai", "twitter", "linkedin", "tiktok", "bytedance", "snapchat",
  "pinterest", "reddit", "spotify", "shopify", "palantir", "databricks", "snowflake", "doordash", "instacart",
  "robinhood", "coinbase", "paypal", "cisco", "dell", "lenovo", "samsung", "sony",
  "ford", "general motors", "gm", "stellantis", "chrysler", "toyota", "honda", "nissan", "bmw", "mercedes", "volkswagen",
  "rivian", "lucid", "waymo", "zoox", "bosch", "denso", "aptiv", "magna", "yazaki",
  "gentex", "borgwarner", "boeing", "airbus", "lockheed", "lockheed martin", "northrop", "raytheon", "rtx",
  "general dynamics", "blue origin", "nasa", "general electric", "siemens", "honeywell", "3m", "caterpillar",
  "john deere", "exxon", "chevron", "disney", "pixar", "marvel", "lucasfilm", "warner bros",
  "paramount", "sony pictures", "a24", "hbo", "hulu", "nbc", "cbs", "cnn", "espn",
  "buzzfeed", "new york times", "washington post", "goldman", "goldman sachs", "morgan stanley", "jpmorgan",
  "jp morgan", "citi", "citigroup", "bank of america", "wells fargo", "barclays", "ubs", "deutsche bank",
  "blackrock", "blackstone", "kkr", "carlyle", "citadel", "jane street", "two sigma", "bridgewater", "fidelity",
  "vanguard", "charles schwab", "mckinsey", "bain", "bcg", "boston consulting", "deloitte", "pwc", "kpmg",
  "ernst & young", "accenture", "mayo clinic", "cleveland clinic", "kaiser", "johns hopkins", "pfizer", "moderna",
  "johnson & johnson", "merck", "abbvie", "medtronic", "stryker", "boston scientific", "genentech", "harvard", "yale",
  "princeton", "stanford", "mit", "caltech", "berkeley", "ucla", "columbia", "cornell", "upenn", "wharton",
  "university of michigan", "umich", "michigan state", "ohio state", "purdue", "georgia tech", "carnegie mellon",
  "nyu", "usc", "duke", "northwestern", "walmart", "costco", "starbucks", "mcdonald's", "mcdonalds",
  "chipotle", "nike", "adidas", "lululemon", "coca-cola", "pepsi", "procter & gamble", "p&g", "unilever", "nestle",
  "fedex", "united airlines", "american airlines", "nfl", "nba", "mlb", "nhl", "mls",
  "ncaa", "y combinator", "sequoia", "andreessen", "a16z", "ideo", "wieden", "ogilvy", "riot games", "epic games",
  "nintendo", "activision", "blizzard", "electronic arts", "ubisoft"
];

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATTERNS = BANNED_ORG_NAMES.map(n => [n, new RegExp(`(^|[^a-z0-9])${escape(n)}([^a-z0-9]|$)`, "i")]);

export function findCompanyNames(text) {
  if (!text) return [];
  const hits = [];
  for (const [name, re] of PATTERNS) if (re.test(String(text))) hits.push(name);
  return hits;
}
