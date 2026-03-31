export interface Market {
  id: string;
  conditionId: string;
  question: string;
  slug: string;
  endDate: string;
  tokens: Token[];
  category?: string;
}

export interface Token {
  tokenID: string;
  outcome: string;
  outcome: string;
}

export interface Orderbook {
  bids: { price: string; size: string }[];
  asks: { price: string; size: string }[];
}

export interface ArbitrageOpportunity {
  market: Market;
  yesBestAsk: number;
  noBestAsk: number;
  sum: number;
  gap: number;
  profitAfterFees: number;
  feeRate: number;
}

export interface PaperTrade {
  id: string;
  timestamp: string;
  marketId: string;
  question: string;
  yesAsk: number;
  noAsk: number;
  sum: number;
  gap: number;
  profitAfterFees: number;
  feeRate: number;
  status: 'open' | 'won' | 'lost' | 'expired';
  outcome?: string;
  winningSide?: string;
  payout?: number;
  actualPnl?: number;
}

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
