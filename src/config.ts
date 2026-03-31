export interface Config {
  minGap: number;
  minProfit: number;
  maxTradeSize: number;
  marketTypes: string[];
  checkInterval: number;
  live: boolean;
  privateKey?: string;
  apiKey?: string;
  apiSecret?: string;
  apiPassphrase?: string;
  proxyWallet?: string;
}

function envOptional(key: string): string | undefined {
  return process.env[key] || undefined;
}

function envNumber(key: string, defaultVal: number): number {
  const raw = process.env[key];
  if (!raw) return defaultVal;
  const n = parseFloat(raw);
  return isNaN(n) ? defaultVal : n;
}

export function loadConfig(): Config {
  return {
    minGap: envNumber("MIN_GAP", 0.95),
    minProfit: envNumber("MIN_PROFIT", 0.01),
    maxTradeSize: envNumber("MAX_TRADE_SIZE", 50),
    marketTypes: (envOptional("MARKET_TYPES") || "tennis,nba,soccer").split(",").map(s => s.trim()),
    checkInterval: envNumber("CHECK_INTERVAL", 30000),
    live: process.env.LIVE === "true",
    privateKey: envOptional("PRIVATE_KEY"),
    apiKey: envOptional("API_KEY"),
    apiSecret: envOptional("API_SECRET"),
    apiPassphrase: envOptional("API_PASSPHRASE"),
    proxyWallet: envOptional("PROXY_WALLET_ADDRESS"),
  };
}
