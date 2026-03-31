const { Config } = require("./config");

const CLOB_URL = "https://clob.polymarket.com";
const GAMMA_URL = "https://gamma-api.polymarket.com";

// Market categories and their Polymarket slugs
const CATEGORY_SLUGS: Record<string, string[]> = {
  tennis: ["wta", "atp", "tennis"],
  nba: ["nba"],
  soccer: ["epl", "laliga", "serie-a", "bundesliga", "mls", "ligue-1", "champions-league", "europa-league", "copa-america"],
  politics: ["presidential", "election", "congress", "senate"],
  crypto: ["bitcoin", "ethereum", "btc", "eth"],
  other: [],
};

// Markets to avoid (high fee, low edge)
const AVOID_KEYWORDS = [
  "up-or-down", "5m", "15m", "1h", "minute",
];

export async function fetchMarkets(nextCursor: string = "MA==", maxMarkets: number = 200): Promise<{ markets: any[]; nextCursor: string }> {
  const url = `${GAMMA_URL}/markets?closed=false&limit=${maxMarkets}&offset=0&order=endDate&ascending=true`;
  
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch markets: ${res.status}`);
    const data = await res.json();
    return { markets: Array.isArray(data) ? data : [], nextCursor: "MA==" };
  } catch (e) {
    console.error(`[API] Failed to fetch markets: ${(e as Error).message}`);
    return { markets: [], nextCursor: "MA==" };
  }
}

export function filterMarkets(markets: any[], config: Config): any[] {
  return markets.filter(m => {
    const q = (m.question || "").toLowerCase();
    const slug = (m.slug || "").toLowerCase();
    const endDate = m.endDate || "";

    // Skip if already ended
    if (new Date(endDate) < new Date()) return false;

    // Skip avoided keywords (5-minute markets etc)
    for (const kw of AVOID_KEYWORDS) {
      if (q.includes(kw) || slug.includes(kw)) return false;
    }

    // If market types specified, filter by category
    if (config.marketTypes.length > 0 && !config.marketTypes.includes("other")) {
      const matchesType = config.marketTypes.some(type => {
        const slugs = CATEGORY_SLUGS[type] || [];
        return slugs.some(s => slug.includes(s) || q.includes(s));
      });
      if (!matchesType) return false;
    }

    // Must have tokens
    if (!m.tokens || m.tokens.length < 2) return false;

    return true;
  });
}

export async function getOrderbook(tokenId: string): Promise<{ bids: any[]; asks: any[] } | null> {
  try {
    const res = await fetch(`${CLOB_URL}/book?token_id=${encodeURIComponent(tokenId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return { bids: data.bids || [], asks: data.asks || [] };
  } catch {
    return null;
  }
}

export async function getBestAsk(asks: any[]): Promise<number> {
  if (!asks || asks.length === 0) return 0;
  return parseFloat(asks[0].price);
}

export async function getBestBid(bids: any[]): Promise<number> {
  if (!bids || bids.length === 0) return 0;
  return parseFloat(bids[0].price);
}

export async function getFeeRate(tokenId: string): Promise<number> {
  try {
    const res = await fetch(`${CLOB_URL}/fee-rate?token_id=${encodeURIComponent(tokenId)}`);
    if (!res.ok) return 200; // default 2%
    const data = await res.json();
    if (data.fee_rate_bps) return parseInt(String(data.fee_rate_bps), 10);
    if (data.base_fee !== undefined) {
      const bf = Number(data.base_fee);
      return bf > 100 ? bf : Math.round(bf * 10000);
    }
    return 200; // default
  }

export async function getMarketPrice(market: any): Promise<{ yesPrice: number; noPrice: number; sum: number } | null> {
  if (!market.tokens || market.tokens.length < 2) return null;

  const yesToken = market.tokens[0];
  const noToken = market.tokens[1];

  // Try orderbook first
  const yesBook = await getOrderbook(yesToken.tokenID);
  const noBook = await getOrderbook(noToken.tokenID);

  const yesAsk = yesBook ? getBestAsk(yesBook.asks) : 0;
  const noAsk = noBook ? getBestAsk(noBook.asks) : 0;

  if (yesAsk === 0 && noAsk === 0) return null;

  return { yesPrice: yesAsk, noPrice: noAsk, sum: yesAsk + noAsk };
}
