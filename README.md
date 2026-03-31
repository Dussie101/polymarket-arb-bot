# Polymarket Sum-to-One Arbitrage Bot

## Strategy
Finds markets where YES + NO prices sum to less than $1.00.
Buys both sides for guaranteed profit after fees.

## How It Works
1. Fetches active markets from Polymarket Gamma API
2. For each market, gets YES and NO prices from the CLOB orderbook
3. If sum < threshold (e.g., $0.95), logs a paper trade
4. After market resolves, calculates actual P&L
5. Reports daily stats

## Key Metrics
- **Fee rate:** ~2% on sports/tennis markets (not 10% like 5-minute crypto)
- **Minimum gap:** 3 cents to profit after fees
- **Focus markets:** Tennis, NBA, Soccer — longer timeframes, more predictable
- **Avoid:** 5-minute Up/Down crypto markets (high fees, no edge)

## Setup
```bash
npm install
npm run build
npm run paper     # Paper trading (default)
npm run live       # Real trading (needs API keys)
```

## .env
```
MIN_GAP=0.95          # Buy when YES + NO < this
MIN_PROFIT=0.01       # Minimum profit after fees ($)
MAX_TRADE_SIZE=50     # Max $ per trade
MARKET_TYPES=tennis,nba,soccer  # Focus on these
CHECK_INTERVAL=30000  # Check every 30 seconds
LIVE=false           # Set to true for real trading
```
