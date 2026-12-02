// Shared vocabulary for clues, sign-ups and the seed validator.
// orgType is the category label; the real organization name travels separately as clue.org.

export const ORG_TYPES = [
  // tech & engineering
  "big tech", "tech startup", "fintech startup", "enterprise software company", "social media platform",
  "e-commerce company", "video game studio", "semiconductor company", "consumer electronics company",
  "telecom company", "robotics startup", "AI startup", "cybersecurity firm", "IT services firm",
  "auto supplier", "automaker", "EV startup", "aerospace company", "space startup", "defense contractor",
  "energy utility", "clean energy startup", "oil and gas company", "manufacturing plant",
  "industrial equipment maker", "engineering consultancy", "construction company", "architecture firm",
  "logistics company", "airline",
  // creative
  "indie film studio", "major film studio", "production company", "post-production house", "TV network",
  "streaming platform", "ad agency", "creative agency", "design agency", "music label", "recording studio",
  "newsroom", "magazine", "publishing house", "theater company", "orchestra", "museum", "photography studio",
  "content creator business",
  // finance & consulting
  "investment bank", "hedge fund", "private equity firm", "venture capital firm", "commercial bank",
  "credit union", "insurance company", "accounting firm", "management consultancy", "strategy consultancy",
  "real estate firm", "wealth management firm",
  // healthcare & science
  "hospital", "academic medical center", "community clinic", "private practice", "biotech startup",
  "pharmaceutical company", "medical device company", "research lab", "national lab", "public health agency",
  "veterinary clinic", "dental practice",
  // education
  "state university", "private university", "research university", "liberal arts college", "community college",
  "public high school", "private high school", "K-12 school district", "coding bootcamp", "tutoring company",
  // public, legal, other
  "government agency", "city government", "state government", "military", "law firm", "public defender's office",
  "nonprofit", "foundation", "think tank", "political campaign", "startup accelerator",
  // hospitality, sports, trades
  "restaurant", "fine-dining restaurant", "hotel", "food truck", "catering company", "brewery", "retail chain",
  "small business", "family business", "pro sports team", "minor league team", "college athletics program",
  "gym", "sports league", "fire department", "police department", "farm", "national park",
  // self
  "self-employed", "freelance", "student organization", "summer camp", "other"
];

export const FIELDS = [
  "Engineering & Tech", "Creative & Film", "Finance & Consulting", "Healthcare & Science",
  "Education", "Law & Public Service", "Sports & Fitness", "Food & Hospitality",
  "Sales & Marketing", "Operations & Trades", "Student"
];

// Words a typed field guess can use.
export const FIELD_ALIASES = {
  "Engineering & Tech": ["engineering", "tech", "technology", "software", "hardware", "computer science", "it", "data", "robotics"],
  "Creative & Film": ["creative", "film", "movies", "media", "art", "arts", "design", "music", "entertainment", "journalism", "writing", "photography"],
  "Finance & Consulting": ["finance", "consulting", "banking", "investing", "accounting", "business", "real estate", "vc", "private equity"],
  "Healthcare & Science": ["healthcare", "health", "medicine", "medical", "science", "research", "biotech", "nursing", "pharma", "biology", "chemistry"],
  "Education": ["education", "teaching", "teacher", "academia", "school", "professor"],
  "Law & Public Service": ["law", "legal", "government", "public service", "policy", "politics", "military", "nonprofit"],
  "Sports & Fitness": ["sports", "athletics", "fitness", "coaching", "pro sports"],
  "Food & Hospitality": ["food", "culinary", "cooking", "restaurant", "hospitality", "chef", "hotel"],
  "Sales & Marketing": ["sales", "marketing", "advertising", "growth", "brand", "pr", "communications"],
  "Operations & Trades": ["operations", "trades", "manufacturing", "logistics", "construction", "supply chain"],
  "Student": ["student", "school", "college", "university", "undergrad"]
};

// Tags map to a field when the seed record has no explicit field.
export const TAG_TO_FIELD = {
  engineering: "Engineering & Tech", tech: "Engineering & Tech", software: "Engineering & Tech", data: "Engineering & Tech",
  robotics: "Engineering & Tech", hardware: "Engineering & Tech", automotive: "Engineering & Tech",
  film: "Creative & Film", creative: "Creative & Film", design: "Creative & Film", music: "Creative & Film", media: "Creative & Film",
  finance: "Finance & Consulting", consulting: "Finance & Consulting", banking: "Finance & Consulting",
  healthcare: "Healthcare & Science", science: "Healthcare & Science", research: "Healthcare & Science", medicine: "Healthcare & Science",
  education: "Education", teaching: "Education",
  law: "Law & Public Service", government: "Law & Public Service", policy: "Law & Public Service", military: "Law & Public Service",
  sports: "Sports & Fitness", athletics: "Sports & Fitness", fitness: "Sports & Fitness",
  food: "Food & Hospitality", culinary: "Food & Hospitality", hospitality: "Food & Hospitality",
  sales: "Sales & Marketing", marketing: "Sales & Marketing",
  operations: "Operations & Trades", manufacturing: "Operations & Trades", trades: "Operations & Trades",
  student: "Student"
};

export const SENIORITY = ["student", "early", "mid", "late"];

export const SUGGESTED_TAGS = [
  "engineering", "tech", "software", "data", "robotics", "automotive", "hardware", "film", "creative", "design",
  "music", "media", "finance", "consulting", "healthcare", "science", "research", "education", "law", "government",
  "military", "sports", "food", "sales", "marketing", "operations", "manufacturing", "startup", "nonprofit", "student"
];

// Built-in decoy job titles so multiple-choice works even with a tiny deck.
// Generic titles only, no people.
export const DECOY_TITLES = [
  ["Software Engineer", "Engineering & Tech"], ["Data Scientist", "Engineering & Tech"], ["Product Manager", "Engineering & Tech"],
  ["Mechanical Engineer", "Engineering & Tech"], ["Electrical Engineer", "Engineering & Tech"], ["Engineering Manager", "Engineering & Tech"],
  ["Robotics Engineer", "Engineering & Tech"], ["UX Designer", "Creative & Film"], ["Video Editor", "Creative & Film"],
  ["Cinematographer", "Creative & Film"], ["Film Producer", "Creative & Film"], ["Creative Director", "Creative & Film"],
  ["Investment Banking Analyst", "Finance & Consulting"], ["Management Consultant", "Finance & Consulting"],
  ["Financial Analyst", "Finance & Consulting"], ["Venture Capital Associate", "Finance & Consulting"],
  ["Registered Nurse", "Healthcare & Science"], ["Physician", "Healthcare & Science"], ["Research Scientist", "Healthcare & Science"],
  ["Physical Therapist", "Healthcare & Science"], ["High School Teacher", "Education"], ["Professor", "Education"],
  ["Attorney", "Law & Public Service"], ["Policy Analyst", "Law & Public Service"], ["Head Coach", "Sports & Fitness"],
  ["Personal Trainer", "Sports & Fitness"], ["Executive Chef", "Food & Hospitality"], ["Restaurant Owner", "Food & Hospitality"],
  ["Account Executive", "Sales & Marketing"], ["Marketing Manager", "Sales & Marketing"], ["Operations Manager", "Operations & Trades"],
  ["Supply Chain Analyst", "Operations & Trades"], ["Founder", "Engineering & Tech"], ["Computer Science Student", "Student"],
  ["Mechanical Engineering Student", "Student"]
];

export function fieldFromTags(tags = []) {
  for (const t of tags) {
    const f = TAG_TO_FIELD[String(t).toLowerCase()];
    if (f) return f;
  }
  return null;
}
